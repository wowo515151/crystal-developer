import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { failureEvidence } from '../tests/r1-native/evidence.mjs';

const files = [
  'tests/reference-extension/study.ts', 'tests/reference-extension/sdk.mjs', 'scripts/check-reference-sdk.mjs',
  'docs/reference-sdk.md', '.github/workflows/reference-sdk.yml', 'reference-pipeline/build-pack.mjs',
  'reference-pipeline/adopted-pins.json', 'reference-pipeline/facts.json', 'reference-pipeline/planning-assumptions.json',
  'packages/data/src/catalogue.ts', 'packages/data/src/reference-extension.ts', 'packages/data/src/property-reference.ts',
  'packages/data/src/planning-reference-audit.ts', 'packages/data/src/literature-reference.ts', 'packages/data/src/query.ts',
  'packages/data/src/pack.ts', 'packages/data/published-packs.json', 'apps/web/public/data-packs/index.json',
  'apps/headless/src/r1-native.ts', 'apps/headless/src/r1-bootstrap.ts', 'apps/headless/src/r1-state.ts',
  'apps/headless/src/r1-science.ts', 'apps/headless/src/r1-contracts.ts', 'apps/headless/src/project-manifest.ts',
  'packages/compiler/src/research-policy.ts', 'packages/runner/src/run-controller.ts', 'packages/runner/src/runtime-core.ts',
  'packages/runner/src/bridge.ts', 'packages/artifacts/src/store.ts', 'packages/projects/src/store.ts',
  'tests/r1-native/evidence.mjs', 'scripts/check-compiler-policy.mjs', 'packages/contracts/registry.json',
  'packages/contracts/generated/manifest.json', 'package.json', 'package-lock.json',
];
const sha = value => createHash('sha256').update(value).digest('hex');
const report = {
  schema: 1, kind: 'reference-extension-generated-sdk-native-quickjs-phase-c', state: 'running',
  sourceRepository: process.env.GITHUB_REPOSITORY, sourceCommit: process.env.GITHUB_SHA, sourceRef: process.env.GITHUB_REF,
  workflowRunId: process.env.GITHUB_RUN_ID, workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT,
  startedAt: new Date().toISOString(), cases: [], builderCheckpoints: [],
  limitations: [
    'Approved hosted in-process TypeScript/QuickJS/controller/native-broker verification only; no browser Worker, IndexedDB, concrete UI, public-origin, physical-device or production acceptance claim.',
    'Candidate proposal is rebuilt from unchanged active pack pointers. No data adoption, public schema change, capability activation, deployment or source acquisition.',
    'Native fixture input schema with an explicitly unpriced source-bound HP1 scenario; browser workbench input-schema/session admission is not tested here.',
    'Raw IPTS-1948 data survives catalog.describe JSON; modern selection remains unknown and frozen v1 typed rows are explicitly omitted with diagnostic/partial coverage.',
    'Nominal HP quantities/prices/fractions are agent-selected illustrative assumptions; accepted mass/full process cost/financial rankability remain unknown or false.',
    'Portable project, scientific JSON, source/emitted programs and full native results exist only in hosted process memory. Report retains fixed metadata/counts/versions/paths/hashes/safe diagnostic positions, never their bodies or arbitrary exception text.',
  ],
};
let phase = 'hosted-policy';
function save() {
  const text = JSON.stringify(report, null, 2) + '\n';
  assert.ok(Buffer.byteLength(text) <= 256 * 1024);
  mkdirSync('reference-sdk-evidence', { recursive: true }); writeFileSync('reference-sdk-evidence/report.json', text);
}
function positions(diagnostics, program) {
  return diagnostics.slice(0, 64).map(item => {
    const relative = item.file && path.relative(process.cwd(), item.file.fileName).replaceAll('\\', '/');
    const file = relative && !relative.startsWith('../') && /^[A-Za-z0-9_.@/-]{1,512}$/.test(relative) ? relative : undefined;
    const position = item.file && item.start !== undefined ? item.file.getLineAndCharacterOfPosition(item.start) : undefined;
    return { program, code: item.code, ...(file ? { file } : {}), ...(position ? { line: position.line + 1, column: position.character + 1 } : {}) };
  });
}
function projectNativeEvidence(value) {
  const result = {};
  for (const key of ['sourceHash', 'inputHash', 'emittedHash', 'catalogueHash', 'manifestSHA256']) {
    assert.match(value[key], /^[a-f0-9]{64}$/); result[key] = value[key];
  }
  for (const key of ['caseCount', 'scriptBytes', 'emittedBytes', 'bridgeCalls', 'unsupportedHistoricalRows', 'actualNominalAuditFlowEvaluations']) {
    assert.ok(Number.isSafeInteger(value[key]) && value[key] >= 0); result[key] = value[key];
  }
  assert.ok(Array.isArray(value.artifacts) && value.artifacts.length <= 16);
  result.artifacts = value.artifacts.map(row => {
    assert.match(row.id, /^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,199}$/); assert.match(row.hash, /^[a-f0-9]{64}$/);
    assert.ok(Number.isSafeInteger(row.bytes) && row.bytes >= 0);
    return { id: row.id, hash: row.hash, bytes: row.bytes };
  });
  assert.ok(Number.isSafeInteger(value.projectExport.bytes) && value.projectExport.bytes > 0);
  assert.match(value.projectExport.sha256, /^[a-f0-9]{64}$/); assert.equal(value.projectExport.inertImport, true);
  result.projectExport = { bytes: value.projectExport.bytes, sha256: value.projectExport.sha256, inertImport: true };
  assert.ok(Array.isArray(value.methods) && value.methods.length <= 16 && value.methods.every(method => /^[a-zA-Z][a-zA-Z0-9.]{0,79}$/.test(method)));
  result.methods = [...value.methods];
  return result;
}

try {
  assertHostedEnvironment(); assertNoRootExtensions(process.cwd());
  assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
  assert.equal(process.env.GITHUB_REF, 'refs/heads/main'); assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  assert.match(process.env.GITHUB_SHA ?? '', /^[a-f0-9]{40}$/); save();
  report.sourceHashes = Object.fromEntries(files.map(file => [file, sha(readFileSync(file))]));
  const acceptedGenerated = JSON.parse(readFileSync('packages/contracts/generated/manifest.json', 'utf8'));
  const generatedSDK = readFileSync('packages/sdk/generated/crystal.d.ts');
  assert.equal(sha(generatedSDK), acceptedGenerated.outputHashes['packages/sdk/generated/crystal.d.ts']);
  report.generatedArtifacts = { 'packages/sdk/generated/crystal.d.ts': {
    sha256: sha(generatedSDK), bytes: generatedSDK.length,
    binding: 'matches-tracked-accepted-generator-output-manifest; derived-hosted-file-not-Git-source',
  } };
  phase = 'strict-native-and-generated-sdk-study';
  const { default: ts } = await import('typescript'); assert.equal(ts.version, '5.9.3');
  report.typeDiagnostics = []; report.typeDiagnosticCount = 0;
  const common = { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, noEmit: true, skipLibCheck: false,
    allowImportingTsExtensions: true, resolveJsonModule: true, allowSyntheticDefaultImports: true, types: [] };
  for (const config of [
    { name: 'native-controller-and-broker', files: ['apps/headless/src/r1-native.ts', 'apps/headless/src/project-manifest.ts', 'packages/data/src/catalogue.ts'],
      lib: ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts', 'lib.dom.d.ts'] },
    { name: 'actual-generated-sdk-study', files: ['tests/reference-extension/study.ts'], lib: ['lib.es2022.d.ts'],
      baseUrl: process.cwd(), paths: { '@crystal/sdk': ['packages/sdk/generated/crystal.d.ts'] } },
  ]) {
    const program = ts.createProgram(config.files, { ...common, lib: config.lib, ...(config.paths ? { baseUrl: config.baseUrl, paths: config.paths } : {}) });
    const diagnostics = ts.getPreEmitDiagnostics(program); report.typeDiagnosticCount += diagnostics.length;
    report.typeDiagnostics.push(...positions(diagnostics, config.name));
  }
  save(); assert.equal(report.typeDiagnosticCount, 0);
  phase = 'pinned-adapters-and-proposal';
  const packages = ['decimal.js', 'fraction.js', 'quickjs-emscripten-core', '@jitl/quickjs-wasmfile-release-sync'];
  const versions = Object.fromEntries(packages.map(name => [name, JSON.parse(readFileSync('node_modules/' + name + '/package.json', 'utf8')).version]));
  assert.equal(versions['decimal.js'], '10.6.0'); assert.equal(versions['fraction.js'], '5.3.4');
  const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
  for (const name of packages) assert.equal(versions[name], lock.packages['node_modules/' + name].version);
  const [{ default: Decimal }, { default: Fraction }, validators, quickjs, { default: variant }, compilerInputs, builder, cases] = await Promise.all([
    import('decimal.js'), import('fraction.js'), import('../packages/contracts/generated/validators.mjs'),
    import('quickjs-emscripten-core'), import('@jitl/quickjs-wasmfile-release-sync'), import('./check-compiler-policy.mjs'),
    import('../reference-pipeline/build-pack.mjs'), import('../tests/reference-extension/sdk.mjs'),
  ]);
  const built = await builder.buildReferencePack({ Decimal, Fraction, validators, checkpoint: name => {
    assert.match(name, /^[a-z0-9-]{1,100}$/); assert.ok(report.builderCheckpoints.length < 32);
    phase = name; report.builderCheckpoints.push(name); save();
  } });
  report.proposal = { manifestSHA256: built.pointer.manifestSHA256, version: built.manifest.version,
    priorManifestSHA256: built.metadata.priorManifestSHA256, activePointersUnchanged: built.metadata.activePointersUnchanged };
  const compiler = await compilerInputs.loadCompilerPolicyInputs();
  report.adapters = { typescript: ts.version, ...versions };
  const native = await cases.runReferenceSDKCases(built, { validators, ...compiler,
    createVM: () => quickjs.newQuickJSWASMModuleFromVariant(variant),
    runtimeVersion: 'quickjs-emscripten-core@' + versions['quickjs-emscripten-core'],
    onRuntimeFailure: value => {
      assert.ok(['CapabilityError', 'InternalError', 'Error', 'TypeError', 'RangeError', 'SyntaxError', 'withheld'].includes(value.name));
      assert.ok(['RESOURCE_LIMIT', 'SERIALIZATION_INVALID', 'VALIDATION_FAILED', 'UNSUPPORTED', 'INTERNAL_ERROR', 'HANDLE_INVALID', 'withheld'].includes(value.guestCode));
      assert.ok(['engine-memory', 'engine-stack', 'none'].includes(value.resourceHint));
      assert.ok(Array.isArray(value.calls) && value.calls.length <= 16);
      report.runtimeFailure = { name: value.name, guestCode: value.guestCode, resourceHint: value.resourceHint,
        calls: value.calls.map(row => {
          assert.ok(/^[A-Za-z][A-Za-z0-9.]{0,79}$/.test(row.method) && typeof row.ok === 'boolean');
          assert.ok(row.code === null || /^[A-Z][A-Z0-9_]{0,63}$/.test(row.code));
          assert.ok(Number.isSafeInteger(row.responseBytes) && row.responseBytes >= 0 && row.responseBytes <= 1048576);
          return { method: row.method, ok: row.ok, code: row.code, responseBytes: row.responseBytes };
        }) };
    },
    onSafeFailure: value => {
      // The shared failure formatter is already metadata-only. Copy only its closed fields.
      report.nativeFailure = { code: /^[A-Z][A-Z0-9_]{0,63}$/.test(value.code) ? value.code : 'UNCLASSIFIED',
        ...(typeof value.state === 'string' ? { state: value.state } : {}), ...(typeof value.phase === 'string' ? { phase: value.phase } : {}) };
    },
  }, row => {
    assert.match(row.name, /^[a-z0-9-]{1,128}$/); assert.equal(row.state, 'passed'); assert.ok(report.cases.length < 16);
    report.cases.push({ name: row.name, state: 'passed' }); save();
  }, name => { assert.match(name, /^[a-z0-9-]{1,100}$/); phase = name; });
  report.native = projectNativeEvidence(native);
  phase = 'finite-sdk-cases-and-preserved-pointers';
  assert.equal(report.cases.length, 8); assert.equal(report.native.caseCount, 8);
  for (const file of ['packages/data/published-packs.json', 'apps/web/public/data-packs/index.json']) assert.equal(report.sourceHashes[file], sha(readFileSync(file)));
  report.caseCount = report.cases.length; report.state = 'succeeded';
} catch (error) {
  report.state = 'failed';
  const safe = failureEvidence(error);
  report.failure = { phase, code: /^[A-Z][A-Z0-9_]{0,63}$/.test(safe.code) ? safe.code : 'UNCLASSIFIED' };
  process.exitCode = 1;
}
report.finishedAt = new Date().toISOString(); save();
console.log(JSON.stringify({ state: report.state, cases: report.cases.length, typeDiagnosticCount: report.typeDiagnosticCount ?? null }));
