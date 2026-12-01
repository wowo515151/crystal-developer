import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { browserErrorMetadata } from './hosted-browser.mjs';

const out = 'generated-contract-evidence';
const mode = process.env.GENERATION_MODE ?? 'check';
const sha = value => createHash('sha256').update(value).digest('hex');
const report = { schema: 1, task: 'CD-010', kind: 'generated-contracts', state: 'running', mode,
  sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA,
  sourceRef: process.env.GITHUB_REF, workflowRunId: process.env.GITHUB_RUN_ID,
  workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT, startedAt: new Date().toISOString(), checks: [],
  limitations: ['Generated contracts do not implement scientific services or establish host authority.',
    'Generated code stays on the hosted runner. Only JSON hash baseline and evidence return to the source controller.'] };
const save = () => { mkdirSync(out, { recursive: true }); writeFileSync(path.join(out, 'report.json'), JSON.stringify(report, null, 2) + '\n'); };
const run = args => execFileSync(process.execPath, args, { encoding: 'utf8', timeout: 120000, maxBuffer: 4 * 1024 * 1024 });
function files(root, relative = '') {
  const result = [];
  for (const name of readdirSync(path.join(root, relative)).sort()) {
    assert.match(name, /^[A-Za-z0-9_.-]+$/);
    const next = path.posix.join(relative, name), stat = lstatSync(path.join(root, next));
    assert.ok(!stat.isSymbolicLink(), 'generated source cannot contain links');
    if (stat.isDirectory()) result.push(...files(root, next));
    else { assert.ok(stat.isFile() && stat.nlink === 1 && stat.size <= 4 * 1024 * 1024); result.push(next); }
  }
  return result;
}
try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
  assert.ok(['check', 'proposal'].includes(mode)); save();
  run(['--test', 'scripts/generate-contracts.test.mjs']);
  report.checks.push('incompatible registry mutation and stale/missing/extra output rejection');
  const first = '.generated-contract-first', second = '.generated-contract-second';
  run(['scripts/generate-contracts.mjs', '--out', first]);
  run(['scripts/generate-contracts.mjs', '--out', second]);
  const inventory = files(first);
  assert.deepEqual(files(second), inventory, 'generation file set is not deterministic');
  const required = ['packages/contracts/generated/dtos.d.ts', 'packages/contracts/generated/validators.mjs',
    'packages/contracts/generated/manifest.json', 'packages/sdk/generated/crystal.d.ts'];
  for (const name of required) assert.ok(inventory.includes(name), 'required generated source missing: ' + name);
  assert.ok(inventory.length <= 8);
  for (const name of inventory) {
    assert.match(name, /^packages\/(?:contracts|sdk)\/generated\/[A-Za-z][A-Za-z0-9.-]*\.(?:ts|mts|mjs|json)$/);
    assert.deepEqual(readFileSync(path.join(first, name)), readFileSync(path.join(second, name)), 'non-reproducible: ' + name);
  }
  report.checks.push('two independent generations byte-identical');
  report.generatedFiles = Object.fromEntries(inventory.map(name => {
    const bytes = readFileSync(path.join(first, name)); return [name, { sha256: sha(bytes), bytes: bytes.length }];
  }));

  const { default: ts } = await import('typescript');
  report.compilerVersion = ts.version;
  assert.equal(ts.version, '5.9.3');
  const fixture = path.resolve(first, 'contract-types.ts');
  writeFileSync(fixture, `import type { StudyContext } from '@crystal/sdk';
export default async function main(ctx: StudyContext): Promise<void> {
  const catalog = await ctx.catalog.open('tutorial-solid-state@1');
  const material = await ctx.materials.get({ id: 'structure:fixture', catalog });
  const random: number = ctx.random();
  await ctx.view.table({ id: 'view:fixture', data: { rows: [{ random }] } });
  await ctx.view.crystal({ id: 'view:crystal', structureId: material.id });
  await ctx.output.json({ name: 'result', value: { id: material.id, random } });
  // @ts-expect-error catalog IDs are strings
  await ctx.catalog.open(42);
  // @ts-expect-error extra authority and callbacks are not material arguments
  await ctx.materials.get({ id: 'x', callback: () => 1 });
  // @ts-expect-error RNG is synchronous
  const promise: Promise<number> = ctx.random();
  // @ts-expect-error pending methods have no accepted arguments
  await ctx.materials.search({});
  // @ts-expect-error bigint is not a JSON wire value
  await ctx.output.json({ name: 'bad', value: 1n });
  // @ts-expect-error browser globals are absent from guest declarations
  fetch('https://invalid.example');
  // @ts-expect-error Node globals are absent from guest declarations
  process.exit(0);
}
`);
  const options = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Classic, strict: true, noEmit: true,
    skipLibCheck: false, lib: ['lib.es2022.d.ts'], types: [] };
  const program = ts.createProgram([fixture, path.resolve(first, 'packages/sdk/generated/crystal.d.ts'),
    path.resolve(first, 'packages/contracts/generated/dtos.d.ts'), path.resolve(first, 'packages/contracts/generated/validators.d.mts'),
    path.resolve('packages/contracts/src/json.ts')], options);
  const diagnostics = ts.getPreEmitDiagnostics(program);
  report.typeDiagnosticCount = diagnostics.length;
  report.typeDiagnosticsTruncated = diagnostics.length > 128;
  report.typeDiagnostics = diagnostics.slice(0, 128).map(value => {
    const relative = value.file ? path.relative(process.cwd(), value.file.fileName).replaceAll('\\', '/') : undefined;
    const file = relative && !relative.startsWith('/') && relative.split('/').every(part => /^[A-Za-z0-9_@.+-]+$/.test(part) && part !== '.' && part !== '..') ? relative : undefined;
    const position = value.file && value.start !== undefined ? value.file.getLineAndCharacterOfPosition(value.start) : undefined;
    return { code: value.code, ...(file ? { file } : {}), ...(position ? { line: position.line + 1, column: position.character + 1 } : {}) };
  }); save();
  assert.equal(diagnostics.length, 0, 'strict semantic DTO/SDK/wire-guard check failed');
  report.checks.push('strict semantic SDK positive and negative fixtures; no DOM or Node declarations');

  const validatorFile = path.resolve(first, 'packages/contracts/generated/validators.mjs');
  const validatorSource = readFileSync(validatorFile, 'utf8');
  const ast = ts.createSourceFile('validators.mjs', validatorSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  assert.deepEqual(ast.parseDiagnostics, []);
  function inspect(node) {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node) && node.moduleSpecifier)
      assert.fail('standalone validators must bundle runtime helpers without external imports');
    if (ts.isCallExpression(node) || ts.isNewExpression(node)) {
      assert.ok(node.expression.kind !== ts.SyntaxKind.ImportKeyword, 'runtime import forbidden');
      if (ts.isIdentifier(node.expression)) assert.ok(!['require', 'eval', 'Function', 'fetch'].includes(node.expression.text), 'runtime code/data loading forbidden');
    }
    ts.forEachChild(node, inspect);
  }
  inspect(ast);
  const originalFunction = globalThis.Function, originalEval = globalThis.eval;
  let validators;
  try {
    globalThis.Function = function () { throw new Error('Dynamic Function forbidden during standalone validation'); };
    globalThis.eval = function () { throw new Error('Dynamic eval forbidden during standalone validation'); };
    validators = await import(pathToFileURL(validatorFile).href);
    const h = 'a'.repeat(64);
    const cases = [
      ['SourceSnapshot', { documentId: 'document:fixture', revision: 0, source: '', hash: h }, true],
      ['SourceSnapshot', { documentId: 'document:fixture', revision: -1, source: '', hash: h }, false],
      ['RandomArguments', [], true], ['RandomArguments', [1], false],
      ['UnavailableArguments', [], false], ['UnavailableResult', null, false],
      ['UnknownNumber', { status: 'unknown', reasons: ['No evidence'] }, true],
      ['UnknownNumber', { status: 'unknown', value: 0 }, false],
      ['JsonValue', Infinity, false], ['DecimalString', '123.4500', true], ['DecimalString', 123.45, false],
      ['StageImportRequest', { format: 'crystal-research-package', version: 1, bytes: 2097152, sha256: h }, true],
      ['StageImportRequest', { format: 'crystal-research-package', version: 1, bytes: 1, sha256: 'bad' }, false],
      ['StageImportResult', { handle: 'import:fixture', nextOffsetUTF16: 0, receivedBytes: 0, maxChunkUTF16: 65536, expiresInMs: 600000 }, true],
      ['WriteImportChunkRequest', { handle: 'import:fixture', offsetUTF16: 0, text: '{"schema":1}' }, true],
      ['WriteImportChunkRequest', { handle: 'import:fixture', offsetUTF16: -1, text: 'x'.repeat(65537) }, false],
      ['WriteImportChunkResult', { handle: 'import:fixture', nextOffsetUTF16: 12, receivedBytes: 12, complete: false }, true],
      ['WriteImportChunkResult', { handle: 'import:fixture', nextOffsetUTF16: 2097153, receivedBytes: 12, complete: true }, false],
      ['ImportResearchPackageRequest', { handle: 'import:fixture', newProjectId: 'project:restored' }, true],
      ['ImportResearchPackageRequest', { handle: 'import:fixture', unexpected: true }, false],
      ['ImportResearchPackageResult', { projectId: 'project:restored', revision: 1, imported: true, executed: false,
        activeProjectUnchanged: true, replayPerformed: false, scientificQualification: 'not-assessed', replayBlockers: [],
        missingDependencyCount: 0, transferSHA256: h, transferBytes: 123, durability: 'indexeddb', unsaved: false, warning: null }, true],
      ['ImportResearchPackageResult', { projectId: 'project:restored', revision: 1, imported: true, executed: false,
        activeProjectUnchanged: true, replayPerformed: false, scientificQualification: 'not-assessed', replayBlockers: [],
        missingDependencyCount: 0, transferSHA256: h, transferBytes: 123, durability: 'memory', warning: 'Unsaved' }, false],
      ['ImportResearchPackageResult', { projectId: 'project:restored', revision: 1, imported: true, executed: false,
        activeProjectUnchanged: true, replayPerformed: false, scientificQualification: 'not-assessed', replayBlockers: [],
        missingDependencyCount: 0, transferSHA256: h, transferBytes: 123, durability: 'memory', unsaved: true }, false],
      ['ReadImportArchiveRequest', { offsetUTF16: 0, limitUTF16: 1 }, true],
      ['ReadImportArchiveRequest', { offsetUTF16: 2097152, limitUTF16: 65536, expectedSHA256: h }, true],
      ['ReadImportArchiveRequest', { offsetUTF16: 0, limitUTF16: 1, projectId: 'project:foreign' }, false],
      ['ReadImportArchiveRequest', { offsetUTF16: -1, limitUTF16: 65537 }, false],
      ['ReadImportArchiveResult', { projectId: 'project:restored', packageId: 'package:source/1', sha256: h, bytes: 1,
        totalUTF16: 1, offsetUTF16: 0, nextOffsetUTF16: 1, text: 'x', complete: true, trust: 'inert-user-data' }, true],
      ['ReadImportArchiveResult', { projectId: 'project:restored', packageId: 'package:source', sha256: h, bytes: 1,
        totalUTF16: 1, offsetUTF16: 0, nextOffsetUTF16: 1, text: 'x', complete: true, trust: 'model-authority' }, false]
    ];
    for (const [name, value, expected] of cases) {
      const validate = validators['validate' + name];
      assert.equal(typeof validate, 'function', name + ' validator export absent');
      assert.equal(validate(value), expected, name + ' standalone result');
    }
    report.standaloneCases = cases.length;
  } finally { globalThis.Function = originalFunction; globalThis.eval = originalEval; }
  report.checks.push('standalone ESM imports and validates with Function/eval disabled and no external imports');

  if (mode === 'check') {
    run(['scripts/generate-contracts.mjs']);
    run(['scripts/generate-contracts.mjs', '--check']);
    const target = 'packages/sdk/generated/crystal.d.ts', before = readFileSync(target);
    try {
      writeFileSync(target, Buffer.concat([before, Buffer.from('\n// intentional hosted stale-output fixture\n')]));
      const stale = spawnSync(process.execPath, ['scripts/generate-contracts.mjs', '--check'], { encoding: 'utf8', timeout: 120000, maxBuffer: 1024 * 1024 });
      assert.ok(stale.status !== null && stale.status !== 0, 'stale SDK declaration was accepted');
      report.staleDetection = { exitCode: stale.status, detected: true };
    } finally { writeFileSync(target, before); }
    report.checks.push('committed outputs match; deliberate stale declaration fails and is restored');
  }
  writeFileSync(path.join(out, 'manifest.json'), readFileSync(path.join(first, 'packages/contracts/generated/manifest.json')));
  report.state = 'succeeded'; report.finishedAt = new Date().toISOString(); save();
} catch (error) {
  report.state = 'failed'; report.failure = { completedChecks: report.checks.length, ...browserErrorMetadata(error) }; save();
  console.error(error); process.exitCode = 1;
}
