import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';

const ownedSources = [
  'reference-pipeline/planning-assumptions.json',
  'packages/data/src/property-reference.ts',
  'packages/data/src/planning-reference-audit.ts',
  'tests/reference-extension/cases.ts',
  'scripts/check-reference-extension.mjs',
  'docs/reference-extension.md',
  '.github/workflows/reference-extension.yml',
];
const boundSources = [
  'reference-pipeline/adopted-pins.json', 'reference-pipeline/sources.json', 'reference-pipeline/facts.json',
  'literature-pipeline/adopted-pin.json', 'literature-pipeline/sources.json', 'literature-pipeline/facts.json',
  'packages/data/src/literature-reference.ts', 'packages/core/src/properties.ts', 'packages/core/src/composition.ts',
  'packages/core/src/species.ts', 'packages/core/src/rational.ts', 'packages/core/src/reaction.ts',
  'packages/core/src/reaction-matrix.ts', 'packages/core/src/process.ts', 'packages/core/src/material-flow.ts',
  'packages/economics/src/decimal.ts', 'packages/economics/src/scenario.ts', 'packages/economics/src/evaluate.ts',
  'packages/economics/src/replan.ts', 'packages/contracts/src/json.ts', 'packages/contracts/generated/manifest.json',
  'package.json', 'package-lock.json',
];
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const report = {
  schema: 1, kind: 'native-reference-extension-phase-a', state: 'running',
  sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA,
  sourceRef: process.env.GITHUB_REF, workflowRunId: process.env.GITHUB_RUN_ID,
  workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT, startedAt: new Date().toISOString(),
  cases: [], checks: [],
  limitations: [
    'Phase A native modules only; no catalogue, pack, protocol, producer or public capability registration.',
    'Historical IPTS-1948 melting coordinate and maximum error are source-qualified, not a modern Kelvin prediction or statistical confidence interval.',
    'Nominal mass, assay, fractions, grade, CAD prices, package size and MOQ are explicit audit assumptions, not HP source facts or a supplier quote.',
    'No target withdrawals or accepted product mass; all fourteen process cost categories, quality and capacity remain unknown. No financial rankability.',
    'Only fixed check names, status, counts, versions, positions, hashes and independent numerical assertion labels are retained; no source text, emitted code, source maps, full records or exception bodies.',
  ],
};
let activeCheck = 'hosted-policy';
function save() {
  const text = JSON.stringify(report, null, 2) + '\n';
  assert.ok(Buffer.byteLength(text) <= 256 * 1024);
  mkdirSync('reference-extension-evidence', { recursive: true });
  writeFileSync('reference-extension-evidence/report.json', text);
}
function errorMetadata(error) {
  const allowedNames = new Set(['Error', 'AssertionError', 'PropertyReferenceError', 'PlanningReferenceError', 'LiteratureReferenceError', 'CompositionError', 'PropertyError', 'ProcessError', 'EconomicsError', 'JsonWireError']);
  const name = error && typeof error === 'object' && allowedNames.has(error.name) ? error.name : 'Error';
  const allowedCodes = new Set(['ERR_ASSERTION', 'DATA_CORRUPT', 'VALIDATION_FAILED', 'RESOURCE_LIMIT', 'UNSUPPORTED_CAPABILITY']);
  const code = error && typeof error === 'object' && allowedCodes.has(error.code) ? error.code : 'CHECK_FAILED';
  return { name, code };
}

try {
  // No third-party import, native fixture execution or acquisition precedes these guards.
  assertHostedEnvironment();
  assertNoRootExtensions(process.cwd());
  save();
  activeCheck = 'adopted-source-byte-and-facts-bindings';
  const adopted = JSON.parse(readFileSync('reference-pipeline/adopted-pins.json', 'utf8'));
  assert.equal(adopted.state, 'adopted-byte-pins-awaiting-native-fact-mapping');
  for (const file of ['reference-pipeline/sources.json', 'reference-pipeline/facts.json']) {
    assert.equal(sha(readFileSync(file)), adopted.sourceHashes[file]);
  }
  const hp = JSON.parse(readFileSync('literature-pipeline/adopted-pin.json', 'utf8'));
  assert.equal(hp.state, 'adopted');
  assert.equal(sha(readFileSync('literature-pipeline/facts.json')), hp.facts.sha256);
  report.sourceHashes = Object.fromEntries([...ownedSources, ...boundSources].map(file => [file, sha(readFileSync(file))]));
  report.checks.push('exact-adopted-source-and-facts-bindings');
  activeCheck = 'strict-native-reference-typecheck';
  const { default: ts } = await import('typescript');
  assert.equal(ts.version, '5.9.3');
  const program = ts.createProgram(ownedSources.filter(file => file.endsWith('.ts')), {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true,
    resolveJsonModule: true, allowSyntheticDefaultImports: true,
    types: [], lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'],
  });
  const diagnostics = ts.getPreEmitDiagnostics(program);
  report.typeDiagnosticCount = diagnostics.length;
  report.typeDiagnostics = diagnostics.slice(0, 64).map(item => {
    const relative = item.file && path.relative(process.cwd(), item.file.fileName).replaceAll('\\', '/');
    const file = relative && !relative.startsWith('../') && /^[A-Za-z0-9_.@/-]{1,512}$/.test(relative) ? relative : undefined;
    const position = item.file && item.start !== undefined ? item.file.getLineAndCharacterOfPosition(item.start) : undefined;
    return { code: item.code, ...(file ? { file } : {}), ...(position ? { line: position.line + 1, column: position.character + 1 } : {}) };
  });
  save(); assert.equal(diagnostics.length, 0);
  report.checks.push('strict-noEmit-skipLibCheck-false');
  activeCheck = 'pinned-hosted-adapters';
  assert.equal(JSON.parse(readFileSync('node_modules/decimal.js/package.json', 'utf8')).version, '10.6.0');
  assert.equal(JSON.parse(readFileSync('node_modules/fraction.js/package.json', 'utf8')).version, '5.3.4');
  const [{ default: Decimal }, { default: Fraction }, validators, rational, economics, cases] = await Promise.all([
    import('decimal.js'), import('fraction.js'), import('../packages/contracts/generated/validators.mjs'),
    import('../packages/core/src/rational.ts'), import('../packages/economics/src/evaluate.ts'),
    import('../tests/reference-extension/cases.ts'),
  ]);
  const elements = JSON.parse(readFileSync('packages/contracts/schemas/v1/Element.schema.json', 'utf8')).enum;
  assert.ok(elements.every(element => validators.validateElement(element)));
  const contracts = {
    elements, validateComposition: validators.validateComposition, validateProvenance: validators.validateProvenance,
    validatePhase: validators.validatePhase, validateSpecimen: validators.validateSpecimen,
  };
  report.adapters = { typescript: ts.version, decimal: '10.6.0', fraction: '5.3.4', actualGeneratedValidators: true };
  report.native = await cases.runReferenceExtensionCases({
    contracts, Decimal, createArithmetic: () => new rational.RationalArithmetic(Fraction),
    createEconomics: () => new economics.EconomicsEngine(Decimal, Fraction, contracts),
  }, row => {
    assert.ok(report.cases.length < 64);
    assert.match(row.name, /^[a-z0-9-]{1,128}$/);
    assert.equal(row.state, 'passed');
    report.cases.push({ name: row.name, state: 'passed' }); save();
  }, name => { activeCheck = name; });
  activeCheck = 'finite-case-count';
  assert.equal(report.cases.length, 26);
  assert.equal(report.native.caseCount, 26);
  assert.ok(report.native.actualCostFlowEvaluations >= 2);
  report.checks.push('historical-maximum-interval-and-scale-isolation', 'actual-reaction-flow-process-cost-recomputation',
    'literal-0.142264077kg-and-0.912840385CAD', 'unknowns-no-withdrawal-no-rankability',
    'source-pin-assay-fraction-model-and-mutation-negatives');
  report.caseCount = report.cases.length;
  report.state = 'succeeded';
} catch (error) {
  report.state = 'failed';
  report.error = { check: activeCheck, ...errorMetadata(error) };
  process.exitCode = 1;
}
report.finishedAt = new Date().toISOString();
save();
console.log(JSON.stringify({ state: report.state, cases: report.cases.length, typeDiagnosticCount: report.typeDiagnosticCount ?? null }));
