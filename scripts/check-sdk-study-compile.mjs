// Hosted-only declaration generation and compile-only checks. No guest is run.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
let phase = 'BOOTSTRAP';
try {
const { default: ts } = await import('typescript');
const { compile } = await import('json-schema-to-typescript');
const { sdkDeclaration } = await import('./generate-contracts.mjs');
const { compileResearch } = await import('../packages/compiler/src/research-policy.ts');
assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
assert.equal(process.env.RUNNER_OS, 'Linux');
assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
assert.equal(process.env.GITHUB_SHA, process.env.EXPECTED_SHA);
assert.equal(process.env.GITHUB_RUN_ATTEMPT, '1');
assert.equal(process.version, 'v24.22.3');
assert.equal(ts.version, '5.9.3');
const sha = value => createHash('sha256').update(value).digest('hex');
const json = name => JSON.parse(readFileSync(name, 'utf8'));
phase = 'SCHEMAS';
const directory = 'packages/contracts/schemas/v1';
const schemas = readdirSync(directory).sort().map(name => {
  assert.match(name, /^[A-Za-z][A-Za-z0-9]*\.schema\.json$/);
  return json(directory + '/' + name);
});
const byId = new Map(schemas.map(s => [s.$id, s]));
assert.equal(byId.size, schemas.length);
const manifest = json('packages/contracts/generated/manifest.json');
for (const [name, digest] of Object.entries(manifest.sourceHashes))
  assert.equal(sha(readFileSync(name)), digest, 'generator input identity');
const rejectAll = schema => schema.not && Object.keys(schema.not).length === 0;
function rewrite(value, atRoot = false) {
  if (Array.isArray(value)) return value.map(next => rewrite(next));
  if (!value || typeof value !== 'object') return value;
  const result = Object.create(null);
  for (const [key, next] of Object.entries(value)) {
    if (key === '$schema' || key === '$id') continue;
    if (key === '$ref') {
      assert.ok(byId.has(next));
      result[key] = '#/definitions/Generated' + next.slice('urn:crystal:v1:'.length);
    } else if (key === 'title' && atRoot) result[key] = 'Generated' + next;
    else result[key] = rewrite(next);
  }
  return result;
}
// Same declaration transformation as generate-contracts.mjs. The checked-in
// manifest's output hashes independently require byte identity with its output.
const accepted = schemas.filter(s => !rejectAll(s));
const aggregate = { title: 'GeneratedDtoCatalogue', type: 'object', additionalProperties: false,
  properties: Object.fromEntries(accepted.map(s => [s.title, { $ref: '#/definitions/Generated' + s.title }])),
  required: accepted.map(s => s.title),
  definitions: Object.fromEntries(accepted.map(s => ['Generated' + s.title, rewrite(s, true)])) };
phase = 'DTO_GENERATION';
const body = await compile(aggregate, 'GeneratedDtoCatalogue', { bannerComment: '',
  $refOptions: { resolve: { external: false } }, unreachableDefinitions: true,
  enableConstEnums: false, unknownAny: true, format: true });
const parsed = ts.createSourceFile('dtos.d.ts', body, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
assert.deepEqual(parsed.parseDiagnostics, []);
let dataBody = body;
for (const node of [...parsed.statements].reverse()) {
  if (!ts.isInterfaceDeclaration(node)) continue;
  assert.ok(!node.heritageClauses?.length && !node.typeParameters?.length);
  assert.match(node.getText(parsed), /^export interface Generated[A-Za-z0-9_]+\s*\{/);
  const brace = body.indexOf('{', node.name.end);
  assert.ok(brace < node.end && body[node.end - 1] === '}');
  dataBody = dataBody.slice(0, node.getStart(parsed)) + 'export type ' + node.name.text + ' = ' +
    body.slice(brace, node.end) + ';' + dataBody.slice(node.end);
}
const dtos = '// Generated from checked-in JSON Schemas. Do not edit.\n' + dataBody.trim() + '\n\n' +
  schemas.map(s => `export type ${s.title} = ${rejectAll(s) ? 'never' : `GeneratedDtoCatalogue[${JSON.stringify(s.title)}]`};`).join('\n') + '\n';
phase = 'DTO_IDENTITY';
assert.equal(sha(dtos), manifest.outputHashes['packages/contracts/generated/dtos.d.ts']);
phase = 'SDK_IDENTITY';
const sdkDeclarations = sdkDeclaration(dtos, json('packages/contracts/registry.json'), byId);
assert.equal(sha(sdkDeclarations), manifest.outputHashes['packages/sdk/generated/crystal.d.ts']);

phase = 'LIBRARIES';
const libRoot = new URL('.', 'file://' + ts.getDefaultLibFilePath({ target: ts.ScriptTarget.ES2022 })).pathname;
const libraries = new Map();
function collect(name) {
  if (libraries.has(name)) return;
  assert.match(name, /^lib\.(?:es(?:5|6|20(?:15|16|17|18|19|20|21|22))(?:\.[a-z0-9]+)*|decorators(?:\.legacy)?)\.d\.ts$/);
  assert.ok(!name.includes('.full.') && libraries.size < 100);
  const source = readFileSync(new URL(name, 'file://' + libRoot), 'utf8');
  libraries.set(name, source);
  const file = ts.createSourceFile(name, source, ts.ScriptTarget.ES2022, true, ts.ScriptKind.TS);
  assert.equal(file.referencedFiles.length, 0); assert.equal(file.typeReferenceDirectives.length, 0);
  for (const ref of file.libReferenceDirectives) collect('lib.' + ref.fileName + '.d.ts');
}
collect('lib.es2022.d.ts');
const main = body => 'import type { StudyContext } from "@crystal/sdk";\n' +
  'export default async function main(ctx: StudyContext): Promise<void> { ' + body + ' }\n';
const fixtures = [
  { source: main('const n: number = ctx.random(); await ctx.log({ level: "info", message: "synthetic", data: n });'), accepted: true },
  { source: main('await ctx.log({ level: "debug", message: "synthetic" });'), code: 2322 },
  { source: main('ctx.nonexistent();'), code: 2339 },
  { source: main('await ctx.models.list();'), category: 'type' },
  { source: 'import type { StudyContext } from "other"; export default async function main(ctx: StudyContext): Promise<void> {}', code: 'IMPORT_POLICY' },
  { source: 'export default async function main(ctx: number): Promise<void> {}', code: 'ENTRY_SIGNATURE' },
];
for (const [revision, fixture] of fixtures.entries()) {
  phase = ['POSITIVE', 'LOG_TYPE', 'UNKNOWN_MEMBER', 'PENDING', 'IMPORT_POLICY', 'SIGNATURE'][revision];
  const snapshot = { documentId: 'document:sdk-study', revision, hash: sha(fixture.source), source: fixture.source };
  const result = compileResearch(ts, { snapshot, sdkDeclarations, libraries });
  assert.equal(result.documentId, snapshot.documentId); assert.equal(result.revision, revision);
  assert.equal(result.hash, snapshot.hash); assert.equal(result.compilerVersion, '5.9.3');
  assert.equal(result.accepted, !!fixture.accepted);
  if (fixture.accepted) {
    assert.ok(result.emitted?.javascript && result.emitted?.sourceMap);
    assert.equal(JSON.parse(result.emitted.sourceMap).version, 3);
    assert.ok(!result.diagnostics.some(d => d.severity === 'error'));
  } else {
    assert.equal(result.emitted, undefined);
    assert.ok(result.diagnostics.some(d => d.severity === 'error' &&
      (fixture.code === undefined || d.code === fixture.code) && (fixture.category === undefined || d.category === fixture.category)));
  }
}
console.log('SDK_STUDY_COMPILE_PASSED');
} catch {
  console.log('SDK_PHASE_' + phase + '_FAILED');
  process.exitCode = 1;
}
