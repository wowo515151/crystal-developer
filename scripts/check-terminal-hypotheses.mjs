import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { browserErrorMetadata } from './hosted-browser.mjs';
import { generateNativeContracts } from './generate-contracts-native.mjs';

// Authorize before importing actual installed dependencies or running fixtures.
assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
const sources = ['packages/candidates/src/terminal-hypotheses.ts', 'tests/terminal-hypotheses/terminal.test.ts',
  'scripts/check-terminal-hypotheses.mjs', 'docs/terminal-hypotheses.md', '.github/workflows/terminal-hypotheses.yml',
  'packages/candidates/src/proposals.ts', 'tests/candidates/fixtures.ts',
  'packages/core/src/reaction.ts', 'packages/core/src/reaction-matrix.ts', 'packages/core/src/species.ts',
  'packages/core/src/process.ts', 'packages/core/src/material-flow.ts', 'packages/core/src/properties.ts',
  'packages/core/src/structures.ts', 'packages/core/src/composition.ts', 'packages/core/src/rational.ts',
  'packages/planner/src/index.ts', 'packages/planner/src/search.ts', 'packages/contracts/src/json.ts',
  'tests/planner/fixtures.ts', 'tests/process/fixtures.ts', 'tests/reactions/fixtures.ts',
  'tests/composition/fixtures.ts', 'tests/material-flow/fixtures.ts',
  'packages/contracts/generated/manifest.json', 'packages/contracts/schemas/v1/Element.schema.json', 'package-lock.json',
  'scripts/generate-contracts-native.mjs', 'packages/contracts/src/native-schema-runtime.mjs'];
const sha = value => createHash('sha256').update(value).digest('hex');
const report = { schema: 1, task: 'terminal-hypotheses-source-preparation', kind: 'bounded-reviewed-terminal-template-hypotheses', state: 'running',
  sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF,
  workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT,
  sourceHashes: Object.fromEntries(sources.map(file => [file, sha(readFileSync(file))])), generatedArtifacts: {}, checks: [], expectedCaseCount: 25, typeDiagnostics: [],
  limitations: ['Synthetic template/analog conformance only; no real source admission, chemical plausibility, SDK/producer activation or full campaign/task acceptance.',
    'Actual pinned Fraction.js and generated contract validators execute only on the approved hosted runner.',
    'Exact balance and independent precursor routes do not prove phase selectivity, kinetics, stability, thermodynamics, growth, yield, joint stock allocation or complete candidate manufacturing route.'] };
let phase = 'generated-contract-artifact-binding';
const save = () => { const text = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(text) <= 256 * 1024);
  mkdirSync('terminal-hypotheses-evidence', { recursive: true }); writeFileSync('terminal-hypotheses-evidence/report.json', text); };
try {
  save();
  // The historical manifest is retained as history. Generate the current native
  // contracts using the existing reviewed native generator, only on this host.
  const generated = generateNativeContracts();
  const nativeManifest = JSON.parse(generated['packages/contracts/generated/manifest.json']);
  report.nativeContractManifestSHA256 = sha(generated['packages/contracts/generated/manifest.json']);
  report.nativeContractSourceHashes = nativeManifest.sourceHashes;
  for (const file of ['packages/contracts/generated/validators.mjs', 'packages/contracts/generated/dtos.d.ts', 'packages/contracts/generated/validators.d.mts']) {
    const body = Buffer.from(generated[file]); assert.ok(body.length > 0 && body.length <= 16 * 1024 * 1024);
    const sha256 = sha(body); assert.match(nativeManifest.outputHashes[file], /^[a-f0-9]{64}$/);
    assert.equal(sha256, nativeManifest.outputHashes[file]);
    writeFileSync(file, body, { flag: 'wx' });
    report.generatedArtifacts[file] = { sha256, bytes: body.length,
      binding: 'matches-native-generated-manifest; derived-hosted-file-not-Git-source' }; save();
  }
  phase = 'strict-types';
  const { default: ts } = await import('typescript'); assert.equal(ts.version, '5.9.3');
  const program = ts.createProgram(sources.filter(file => file.endsWith('.ts')), { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, noEmit: true, skipLibCheck: false,
    allowImportingTsExtensions: true, lib: ['lib.es2022.d.ts'], types: [] });
  const diagnostics = ts.getPreEmitDiagnostics(program); report.typeDiagnosticCount = diagnostics.length;
  report.typeDiagnosticsTruncated = diagnostics.length > 256;
  report.typeDiagnostics = diagnostics.slice(0, 256).map(item => {
    const relative = item.file?.fileName.replaceAll('\\', '/').split('/').slice(-4).join('/');
    return { code: item.code, ...(relative && /^[A-Za-z0-9_./@+-]{1,256}$/.test(relative) ? { file: relative } : {}),
      ...(item.file && item.start !== undefined ? (() => { const point = item.file.getLineAndCharacterOfPosition(item.start); return { line: point.line + 1, column: point.character + 1 }; })() : {}) };
  }); save(); assert.deepEqual(report.typeDiagnostics, []);
  phase = 'actual-fraction-api';
  const metadata = JSON.parse(readFileSync('node_modules/fraction.js/package.json', 'utf8')); assert.equal(metadata.version, '5.3.4');
  const { default: Fraction } = await import('fraction.js');
  assert.equal(new Fraction('9007199254740993').sub(new Fraction('9007199254740992')).toFraction(), '1');
  assert.equal(new Fraction('1/2').add(new Fraction('1/2')).toFraction(), '1');
  report.fraction = { version: metadata.version, exactIntegerDifference: true, exactHalfSum: true }; save();
  phase = 'native-terminal-hypothesis-cases';
  const validators = await import('../packages/contracts/generated/validators.mjs');
  const { runTerminalHypothesisChecks } = await import('../tests/terminal-hypotheses/terminal.test.ts');
  const elements = JSON.parse(readFileSync('packages/contracts/schemas/v1/Element.schema.json', 'utf8')).enum;
  await runTerminalHypothesisChecks({ contracts: { ...validators, elements }, Fraction, hash: async text => sha(text), yieldControl: async () => {} }, async (name, run) => {
    assert.match(name, /^[a-z0-9-]{1,100}$/); phase = name; await run(); report.checks.push({ name, state: 'passed' }); save();
  });
  phase = 'exact-fixture-case-count'; report.caseCount = report.checks.length; save();
  assert.equal(report.caseCount, report.expectedCaseCount); assert.equal(new Set(report.checks.map(check => check.name)).size, report.expectedCaseCount);
  report.state = 'succeeded';
} catch (error) { report.state = 'failed'; report.failure = { phase, ...browserErrorMetadata(error) }; process.exitCode = 1; }
save();
