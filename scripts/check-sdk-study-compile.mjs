// Hosted-only declaration generation and compile-only checks. No guest is run.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
let phase = 'BOOTSTRAP';
try {
const { default: ts } = await import('typescript');
const { compile } = await import('json-schema-to-typescript');
const { sdkDeclaration } = await import('./generate-contracts.mjs');
const { declarations } = await import('./sdk-study-declarations.mjs');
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
// The historical manifest predates the current schema tree. The workflow pins
// the complete current tree independently; it must not adopt the old hashes.
assert.equal(schemas.length, 249);
const mismatches = Object.entries(manifest.sourceHashes).filter(([name, digest]) => sha(readFileSync(name)) !== digest).map(([name]) => name).sort();
assert.deepEqual(mismatches, [
  'packages/contracts/registry.json',
  'packages/contracts/schemas/v1/BridgeRequest.schema.json',
  'packages/contracts/schemas/v1/HostCommand.schema.json',
  'scripts/generate-contracts.mjs',
].sort());
assert.equal(schemas.filter(s => !Object.hasOwn(manifest.sourceHashes, directory + '/' + s.title + '.schema.json')).length, 81);
const generator = readFileSync('scripts/generate-contracts.mjs', 'utf8');
const begin = generator.indexOf('const rejectAll ='), end = generator.indexOf('export function sdkDeclaration');
assert.ok(begin >= 0 && end > begin);
const extracted = readFileSync('scripts/sdk-study-declarations.mjs', 'utf8');
assert.equal(extracted, "import assert from 'node:assert/strict';\n\n" + generator.slice(begin, end) + 'export { declarations };\n');
phase = 'DTO_GENERATION';
const dtos = await declarations(schemas, compile);
phase = 'DTO_IDENTITY';
for (const schema of schemas) assert.ok(dtos.includes('export type ' + schema.title + ' = '));
phase = 'SDK_IDENTITY';
const registry = json('packages/contracts/registry.json');
for (const method of registry.methods) {
  assert.ok(byId.has(method.requestSchema) && byId.has(method.responseSchema));
}
const sdkDeclarations = sdkDeclaration(dtos, registry, byId);
for (const method of registry.methods.filter(m => m.surface === 'sdk'))
  assert.ok(sdkDeclarations.includes('readonly ' + method.name.split('.').at(-1) + ':'));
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
// Only fixed-width identities cross the hosted step boundary.
console.log('SDK_STUDY_COMPILE_PASSED ' + sha(dtos) + ' ' + sha(sdkDeclarations));
} catch {
  console.log('SDK_PHASE_' + phase + '_FAILED');
  process.exitCode = 1;
}
