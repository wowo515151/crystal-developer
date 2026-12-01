import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';

const files = [
  'packages/data/src/catalogue.ts', 'packages/data/src/reference-extension.ts', 'reference-pipeline/build-pack.mjs',
  'tests/reference-extension/integration.mjs', 'scripts/check-reference-integration.mjs', 'docs/reference-integration.md',
  '.github/workflows/reference-integration.yml', 'reference-pipeline/planning-assumptions.json', 'reference-pipeline/adopted-pins.json',
  'reference-pipeline/sources.json', 'reference-pipeline/facts.json', 'packages/data/src/property-reference.ts',
  'packages/data/src/planning-reference-audit.ts', 'packages/data/src/literature-reference.ts',
  'literature-pipeline/adopted-pin.json', 'literature-pipeline/facts.json', 'literature-pipeline/sources.json',
  'packages/data/src/query.ts', 'packages/data/src/pack.ts', 'packages/core/src/composition.ts', 'packages/core/src/species.ts',
  'packages/core/src/rational.ts', 'packages/core/src/reaction.ts', 'packages/core/src/reaction-matrix.ts',
  'packages/core/src/process.ts', 'packages/core/src/material-flow.ts', 'packages/core/src/properties.ts',
  'packages/economics/src/decimal.ts', 'packages/economics/src/scenario.ts', 'packages/economics/src/evaluate.ts',
  'packages/economics/src/replan.ts', 'packages/contracts/src/json.ts', 'packages/contracts/generated/manifest.json',
  'packages/contracts/schemas/v1/PropertyRecord.schema.json', 'packages/data/published-packs.json',
  'apps/web/public/data-packs/index.json', 'package.json', 'package-lock.json',
];
const sha = value => createHash('sha256').update(value).digest('hex');
const report = {
  schema: 1, kind: 'native-reference-extension-integration-phase-b', state: 'running',
  sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF,
  workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT,
  startedAt: new Date().toISOString(), checks: [], builderCheckpoints: [], cases: [],
  limitations: [
    'Native Phase B and immutable data-only proposal; no active pointer, existing published file, public schema, app, SDK method or capability activation.',
    'Historical IPTS-1948 raw values are describe JSON. Frozen public v1 PropertyRow excludes these units; actual broker/Worker/export handling is a later separate gate.',
    'Modern-K numeric selection and individual phase applicability remain unknown; raw source known values are not converted or silently discarded from native observations.',
    'Nominal HP audit uses explicitly agent-selected illustrative assumptions, not source facts, human-supplied prices, measured production or a real supplier quotation.',
    'No producer, RouteRow, target withdrawal, accepted mass, complete process cost or financial rankability.',
    'Report contains bounded metadata, paths, hashes, counts, fixed checkpoints/status and safe diagnostic positions only. Data-only proposal is a separate JSON artifact. No raw PDF, source, emitted program, source map, project, browser-download or exception bodies.',
  ],
};
let phase = 'hosted-policy';
function save() {
  const text = JSON.stringify(report, null, 2) + '\n';
  assert.ok(Buffer.byteLength(text) <= 256 * 1024);
  mkdirSync('reference-integration-evidence', { recursive: true });
  writeFileSync('reference-integration-evidence/report.json', text);
}
function errorMetadata(error) {
  const names = new Set(['Error', 'AssertionError', 'CatalogueError', 'ReferenceExtensionError', 'PropertyReferenceError', 'PlanningReferenceError', 'LiteratureReferenceError', 'CompositionError', 'PropertyError', 'ProcessError', 'EconomicsError', 'JsonWireError', 'PackError']);
  const codes = new Set(['ERR_ASSERTION', 'DATA_CORRUPT', 'VALIDATION_FAILED', 'RESOURCE_LIMIT', 'UNSUPPORTED_CAPABILITY', 'COVERAGE_UNAVAILABLE', 'CANCELLED', 'NOT_FOUND']);
  return { name: names.has(error?.name) ? error.name : 'Error', code: codes.has(error?.code) ? error.code : 'CHECK_FAILED' };
}
try {
  // Dependency imports and native fixture execution occur only after hosted/root authorization.
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
  assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
  assert.equal(process.env.GITHUB_REF, 'refs/heads/main'); assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  assert.match(process.env.GITHUB_SHA ?? '', /^[a-f0-9]{40}$/); save();
  report.sourceHashes = Object.fromEntries(files.map(file => [file, sha(readFileSync(file))]));
  phase = 'strict-native-catalogue-and-reference-typecheck';
  const { default: ts } = await import('typescript'); assert.equal(ts.version, '5.9.3');
  const program = ts.createProgram(['packages/data/src/catalogue.ts', 'packages/data/src/reference-extension.ts', 'packages/data/src/query.ts'], {
    target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler,
    strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true,
    resolveJsonModule: true, allowSyntheticDefaultImports: true, types: [], lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'],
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
  phase = 'pinned-hosted-adapters';
  assert.equal(JSON.parse(readFileSync('node_modules/decimal.js/package.json', 'utf8')).version, '10.6.0');
  assert.equal(JSON.parse(readFileSync('node_modules/fraction.js/package.json', 'utf8')).version, '5.3.4');
  const [{ default: Decimal }, { default: Fraction }, validators, builder, cases] = await Promise.all([
    import('decimal.js'), import('fraction.js'), import('../packages/contracts/generated/validators.mjs'),
    import('../reference-pipeline/build-pack.mjs'), import('../tests/reference-extension/integration.mjs'),
  ]);
  const built = await builder.buildReferencePack({ Decimal, Fraction, validators, checkpoint: name => {
    assert.match(name, /^[a-z0-9-]{1,100}$/); assert.ok(report.builderCheckpoints.length < 32);
    phase = name; report.builderCheckpoints.push(name); save();
  } });
  report.proposal = built.metadata;
  report.dataFiles = built.dataFiles;
  report.preservedPublication = { files: built.beforeFiles.length, inventorySHA256: sha(canonicalInventory(built.beforeFiles)) };
  save();
  report.native = await cases.runReferenceIntegrationCases(built, validators, row => {
    assert.match(row.name, /^[a-z0-9-]{1,128}$/); assert.ok(report.cases.length < 32);
    assert.equal(row.state, 'passed');
    report.cases.push({ name: row.name, state: 'passed', ...(Number.isSafeInteger(row.variants) ? { variants: row.variants } : {}) }); save();
  }, name => { phase = name; });
  phase = 'finite-integration-and-preservation';
  assert.equal(report.native.caseCount, 12); assert.equal(report.cases.length, 12);
  assert.deepEqual(builder.publishedInventory(), built.beforeFiles);
  assert.equal(report.sourceHashes['packages/data/published-packs.json'], sha(readFileSync('packages/data/published-packs.json')));
  assert.equal(report.sourceHashes['apps/web/public/data-packs/index.json'], sha(readFileSync('apps/web/public/data-packs/index.json')));
  report.checks.push('all-existing-published-files-and-both-pointers-unchanged', 'new-data-only-proposal-with-exact-inventory',
    'complete-native-canonical-source-graph-reconstruction', 'raw-historical-observation-and-modern-unknown-separated',
    'actual-native-audit-json-and-frozen-v1-unit-boundary', 'rehashed-factual-assumption-index-and-graph-tampering-refused',
    'missing-adapter-partial-cancelled-and-expired-never-issue-qualified-summary');
  report.caseCount = report.cases.length; report.state = 'succeeded';
} catch (error) {
  report.state = 'failed'; report.error = { phase, ...errorMetadata(error) }; process.exitCode = 1;
}
report.finishedAt = new Date().toISOString(); save();
console.log(JSON.stringify({ state: report.state, caseCount: report.cases.length, typeDiagnosticCount: report.typeDiagnosticCount ?? null }));

function canonicalInventory(rows) {
  return JSON.stringify(rows.map(row => ({ path: row.path, bytes: row.bytes, sha256: row.sha256 })));
}
