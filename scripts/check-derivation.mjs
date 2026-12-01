import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { runDerivationCases, derivationFixture } from '../tests/derivation/cases.ts';
import { deriveZT, ztMethod } from '../packages/core/src/derive.ts';
const report = { schema: 1, task: 'R1-native-ZT-foundation', kind: 'native-synthetic-scalar-ZT-derivation', state: 'running', sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF, workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT, startedAt: new Date().toISOString(), cases: [], limitations: [
  'Synthetic-fixture-only known-output profile; real experimental/computed ZT remains unknown until source-backed state/model metadata binding is implemented.',
  'Native internal records; no public SDK activation or R2 scientific validation by this check.',
  'No interpolation, averaging, tensor collapse, phase/form transfer or uncertainty propagation. Input uncertainty is never a zero-width output interval.',
  'Finite IEEE754 physical arithmetic, exact canonical context matching and no intermediate display rounding.'
] };
const save = () => { const json = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(json) <= 2 * 1024 * 1024); mkdirSync('derivation-evidence', { recursive: true }); writeFileSync('derivation-evidence/report.json', json); };
try {
  // Both guards precede every third-party module import and generated-validator import.
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd()); save();
  const { default: ts } = await import('typescript');
  const files = ['packages/core/src/derive.ts', 'tests/derivation/cases.ts'];
  const program = ts.createProgram(files, { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true, lib: ['lib.es2022.d.ts'], types: [] });
  report.typeDiagnostics = ts.getPreEmitDiagnostics(program).map(item => ({ code: item.code, file: item.file?.fileName, ...(item.file && item.start !== undefined ? { line: item.file.getLineAndCharacterOfPosition(item.start).line + 1, column: item.file.getLineAndCharacterOfPosition(item.start).character + 1 } : {}), message: ts.flattenDiagnosticMessageText(item.messageText, '\n') })).slice(0, 60);
  save(); assert.deepEqual(report.typeDiagnostics, []);
  const validators = await import('../packages/contracts/generated/validators.mjs');
  runDerivationCases(validators, row => { report.cases.push(row); save(); });
  const f = derivationFixture(); f.specimen.form = 'unsupported-form';
  assert.equal(validators.validateSpecimen(f.specimen), false);
  const invalid = deriveZT(...f.records, validators, { phase: f.phase, specimen: f.specimen, outputId: f.outputId });
  assert.equal(invalid.status, 'unknown');
  report.cases.push({ name: 'actual-generated-specimen-schema-blocks-malformed-binding', state: 'passed' });
  report.sourceHashes = Object.fromEntries([...files, 'packages/core/src/properties.ts', 'packages/core/src/structures.ts', 'packages/contracts/src/json.ts', 'packages/contracts/schemas/v1/Phase.schema.json', 'packages/contracts/schemas/v1/Specimen.schema.json', 'packages/contracts/schemas/v1/Provenance.schema.json', 'scripts/check-derivation.mjs', 'docs/derivation.md'].map(name => [name, createHash('sha256').update(readFileSync(name)).digest('hex')]));
  report.method = ztMethod; report.actualGeneratedValidators = ['Provenance', 'Phase', 'Specimen']; report.state = 'succeeded';
} catch (error) { report.state = 'failed'; report.error = { name: error.name, message: String(error.message).slice(0, 8192), stack: String(error.stack).slice(0, 16384) }; process.exitCode = 1; }
report.finishedAt = new Date().toISOString(); save(); console.log(JSON.stringify({ state: report.state, cases: report.cases.length, typeDiagnostics: report.typeDiagnostics?.length }));
