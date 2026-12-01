import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { browserErrorMetadata } from './hosted-browser.mjs';

// Authorize before importing actual installed dependencies or running fixtures.
assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
const sources = ['packages/candidates/src/screen.ts', 'tests/candidate-scope/scope.test.ts', 'scripts/check-candidate-scope.mjs', 'docs/candidate-scope.md', '.github/workflows/candidate-scope.yml', 'packages/candidates/src/proposals.ts', 'tests/candidates/proposals.test.ts', 'tests/candidates/fixtures.ts',
  'scripts/check-candidate-proposals.mjs', 'docs/candidate-proposals.md', 'packages/core/src/structures.ts',
  'packages/core/src/composition.ts', 'packages/core/src/rational.ts', 'packages/contracts/src/json.ts',
  'packages/contracts/generated/manifest.json', 'packages/contracts/schemas/v1/Element.schema.json', 'package-lock.json', '.github/workflows/candidate-proposals.yml'];
const sha = value => createHash('sha256').update(value).digest('hex');
const report = { schema: 1, task: 'candidate-scope-source-preparation', kind: 'bounded-native-identity-and-scoped-reference-screen', state: 'running',
  sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF,
  workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT,
  sourceHashes: Object.fromEntries(sources.map(file => [file, sha(readFileSync(file))])), generatedArtifacts: {}, checks: [], expectedCaseCount: 34, typeDiagnostics: [],
  limitations: ['Synthetic exact conformance fixtures only; no real prototype admission, scientific accuracy, SDK activation or real campaign acceptance.',
    'Actual pinned Fraction.js and generated contract validators execute only on the approved hosted runner.',
    'No actual model applicability, relaxation, stability, real reference admission, global/patent novelty or campaign acceptance; charge only explicit pinned heuristic.'] };
let phase = 'generated-contract-artifact-binding';
const save = () => { const text = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(text) <= 256 * 1024);
  mkdirSync('candidate-scope-evidence', { recursive: true }); writeFileSync('candidate-scope-evidence/report.json', text); };
try {
  save();
  const acceptedGenerated = JSON.parse(readFileSync('packages/contracts/generated/manifest.json', 'utf8'));
  for (const file of ['packages/contracts/generated/validators.mjs', 'packages/contracts/generated/dtos.d.ts']) {
    const body = readFileSync(file); assert.ok(body.length > 0 && body.length <= 16 * 1024 * 1024);
    const sha256 = sha(body); assert.match(acceptedGenerated.outputHashes[file], /^[a-f0-9]{64}$/);
    assert.equal(sha256, acceptedGenerated.outputHashes[file]);
    report.generatedArtifacts[file] = { sha256, bytes: body.length,
      binding: 'matches-tracked-accepted-generator-output-manifest; derived-hosted-file-not-Git-source' }; save();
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
  phase = 'native-substitution-cases';
  const validators = await import('../packages/contracts/generated/validators.mjs');
  const { runProposalChecks } = await import('../tests/candidates/proposals.test.ts');
  const elements = JSON.parse(readFileSync('packages/contracts/schemas/v1/Element.schema.json', 'utf8')).enum;
  await runProposalChecks({ contracts: { ...validators, elements }, Fraction, hash: async text => sha(text), yieldControl: async () => {} }, async (name, run) => {
    assert.match(name, /^[a-z0-9-]{1,100}$/); phase = name; await run(); report.checks.push({ name, state: 'passed' }); save();
  });
  assert.equal(report.checks.length, 16);
  phase = 'native-scoped-reference-cases';
  const { runCandidateScopeChecks } = await import('../tests/candidate-scope/scope.test.ts');
  await runCandidateScopeChecks({ contracts: { ...validators, elements }, Fraction, hash: async text => sha(text), yieldControl: async () => {} }, async (name, run) => {
    assert.match(name, /^[a-z0-9-]{1,100}$/); phase = name; await run(); report.checks.push({ name, state: 'passed' }); save();
  });
  phase = 'exact-fixture-case-count'; report.caseCount = report.checks.length; save();
  assert.equal(report.caseCount, 34); assert.equal(new Set(report.checks.map(check => check.name)).size, 34);
  report.state = 'succeeded';
} catch (error) { report.state = 'failed'; report.failure = { phase, ...browserErrorMetadata(error) }; process.exitCode = 1; }
save();
