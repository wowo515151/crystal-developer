import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
import { inspectNoiseReference, noiseRecordSHA256 } from '../detector-reference/noise-inspect.mjs';

const files = ['detector-reference/noise-source.json', 'detector-reference/noise-source-pin.json', 'detector-reference/noise-inspect.mjs',
  'detector-reference/noise-oracles.py', 'detector-reference/noise-oracles.json', 'tests/detectors/noise-reference.test.ts',
  'packages/detectors/src/noise.ts', 'scripts/check-detector-noise-reference.mjs', 'docs/detector-noise-reference.md', '.github/workflows/detector-noise-reference.yml'];
const dependencies = ['packages/detectors/src/context.ts', 'packages/detectors/src/response.ts', 'packages/spectra/src/series.ts',
  'packages/spectra/src/constants.ts', 'packages/contracts/src/json.ts', 'tests/detectors/fixtures.ts', 'tests/detectors/noise.test.ts',
  'tests/detectors/response.test.ts', 'tests/detectors/boundaries.test.ts', 'tests/detectors/oracles.json', 'scripts/acquisition.mjs', 'scripts/bootstrap-policy.mjs', 'package-lock.json',
  'data-pipeline/pipeline.py', 'data-pipeline/normalization.py', 'data-pipeline/reviewed-pins.json'];
const hosted = process.argv.includes('--hosted');
const report = { schema: 1, task: 'CD-062-conditional-manufacturer-noise-reference', state: 'running', execution: hosted ? 'hosted' : 'first-party-offline',
  sourceRepresentationPinned: false, benchmarkAdopted: false, checks: [], limitations: [
    'Worked manufacturer engineering example only; no measured current ASD, admitted benchmark, experimental validation, complete CD-062 acceptance or R2 release is established.',
    'Fact-record digest pins our bounded extraction only. Remote HTML/PDF representation bytes were not downloaded, retained or cryptographically pinned.',
    'Current ASD is inferred from reference NEP times reference responsivity under an explicit wavelength-independent-current-noise assumption; detector and circuit contributions are unresolved.',
    'The native EQE knots adapt the two reported responsivities using independent exact-SI arithmetic. They are not measured EQE or independent validation of the response conversion.',
    'White noise and a unit-gain top-hat 100 kHz ENBW are conditional software assumptions. Neither the guide bandwidth nor the datasheet 30 MHz minus-3dB cutoff establishes ENBW.',
    'Guide bias, temperature and orientation remain unknown. Software declarations must not be joined to the datasheet 20 V reverse-bias condition as measurements.',
    'The guide rectangle and datasheet effective area differ; benchmark area, detectivity, irradiance and response time remain unknown. Separate conditional area controls test only Jones unit arithmetic.',
    'Published intermediate rounding is tested separately from exact arithmetic. Display tolerances and binary64 comparison tolerances are not experimental uncertainty.',
    'Source rights permit no assumed article or figure redistribution; only attributed numerical facts and independently written calculations are retained.'
  ] };
let activeCheck = 'offline policy';
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
function save() {
  mkdirSync('detector-noise-reference-evidence', { recursive: true });
  const bytes = JSON.stringify(report, null, 2) + '\n'; assert.ok(Buffer.byteLength(bytes) <= 131072);
  writeFileSync('detector-noise-reference-evidence/report.json', bytes);
}
async function test(name, work) {
  assert.ok(typeof name === 'string' && name.length <= 200 && /^[A-Za-z0-9 ,.:;()/-]+$/.test(name));
  activeCheck = name; await work(); report.checks.push({ name, state: 'passed' }); save();
}
try {
  assert.deepEqual(process.argv.slice(2), hosted ? ['--hosted'] : []);
  assertNoRootExtensions(process.cwd());
  if (hosted) {
    assertHostedEnvironment();
    for (const [key, env] of [['sourceRepository', 'GITHUB_REPOSITORY'], ['sourceCommit', 'GITHUB_SHA'], ['sourceRef', 'GITHUB_REF'], ['workflowRunId', 'GITHUB_RUN_ID'], ['workflowRunAttempt', 'GITHUB_RUN_ATTEMPT']]) {
      assert.match(process.env[env] ?? '', /^[A-Za-z0-9_./-]{1,256}$/); report[key] = process.env[env];
    }
    const guard = spawnSync('/usr/bin/python3', ['-I', '-B', '-c', "import importlib.util,json;from pathlib import Path;s=importlib.util.spec_from_file_location('cd_noise_reference_host_guard',Path('data-pipeline/pipeline.py'));m=importlib.util.module_from_spec(s);s.loader.exec_module(m);p=json.loads(Path('data-pipeline/reviewed-pins.json').read_bytes());m.assert_hosted(p)"], { encoding: 'utf8', timeout: 30000, maxBuffer: 16384, windowsHide: true });
    assert.equal(guard.status, 0); assert.equal(guard.error, undefined);
    report.pythonPin = JSON.parse(readFileSync('data-pipeline/reviewed-pins.json', 'utf8')).python;
  }
  save();
  const sourceBytes = readFileSync('detector-reference/noise-source.json'), pinBytes = readFileSync('detector-reference/noise-source-pin.json');
  assert.ok(pinBytes.length <= 2048);
  const pin = JSON.parse(pinBytes), inspected = inspectNoiseReference(sourceBytes, pin);
  report.factRecordSHA256 = inspected.factRecordSHA256;
  await test('bounded manufacturer fact extraction matches the local record pin', () => {
    assert.equal(inspected.sourceRepresentationPinned, false);
    assert.equal(inspectNoiseReference(Buffer.from(sourceBytes.toString().replaceAll('\n', '\r\n')), pin).factRecordSHA256, inspected.factRecordSHA256);
  });
  await test('changed facts invalid UTF8 oversized data and false source authority fail pin inspection', () => {
    const changed = Buffer.from(sourceBytes.toString().replace('9.4e-15', '1.4e-15'));
    assert.throws(() => inspectNoiseReference(changed, pin));
    assert.throws(() => inspectNoiseReference(Buffer.alloc(16385), pin));
    assert.throws(() => inspectNoiseReference(Buffer.from([0xff]), pin));
    assert.throws(() => inspectNoiseReference(sourceBytes, { ...pin, state: 'source-representation-adopted' }));
    for (const mutate of [value => { value.sources[0].url = 'https://example.invalid/untrusted'; }, value => { value.sources[0].representationSHA256 = 'a'.repeat(64); }, value => { value.unknowns.adoptedAreaM2 = 6.72e-6; }]) {
      const value = JSON.parse(sourceBytes); mutate(value); const bytes = Buffer.from(JSON.stringify(value));
      assert.throws(() => inspectNoiseReference(bytes, { ...pin, factRecordSHA256: noiseRecordSHA256(bytes) }));
    }
  });
  await test('independent ninety digit stdlib Decimal oracle matches frozen reference values', () => {
    const checked = spawnSync(process.platform === 'win32' ? 'python' : '/usr/bin/python3', ['-I', '-B', 'detector-reference/noise-oracles.py', '--check'], { encoding: 'utf8', timeout: 30000, maxBuffer: 16384, windowsHide: true });
    assert.equal(checked.status, 0); assert.equal(checked.error, undefined);
  });
  if (hosted) {
    activeCheck = 'strict native reference type checking';
    const { default: ts } = await import('typescript');
    const program = ts.createProgram(['tests/detectors/noise-reference.test.ts', 'tests/detectors/noise.test.ts', 'tests/detectors/response.test.ts', 'tests/detectors/boundaries.test.ts'],
      { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext, moduleResolution: ts.ModuleResolutionKind.Bundler, strict: true, noEmit: true, skipLibCheck: false, allowImportingTsExtensions: true, resolveJsonModule: true, allowSyntheticDefaultImports: true, types: [], lib: ['lib.es2022.d.ts'] });
    const diagnostics = ts.getPreEmitDiagnostics(program); report.typeDiagnosticCount = diagnostics.length;
    report.typeDiagnostics = diagnostics.slice(0, 64).map(item => {
      const relative = item.file && path.relative(process.cwd(), item.file.fileName).replaceAll('\\', '/');
      const file = relative && !relative.startsWith('../') && /^[A-Za-z0-9_.@/-]{1,512}$/.test(relative) ? relative : undefined;
      const position = item.file && item.start !== undefined ? item.file.getLineAndCharacterOfPosition(item.start) : undefined;
      return { code: item.code, ...(file ? { file } : {}), ...(position ? { line: position.line + 1, column: position.character + 1 } : {}) };
    });
    save(); assert.equal(diagnostics.length, 0);
  } else report.typeChecking = 'not-run-no-local-third-party-execution';
  const { runNoiseReferenceChecks } = await import('../tests/detectors/noise-reference.test.ts');
  const oracleBytes = readFileSync('detector-reference/noise-oracles.json'); assert.ok(oracleBytes.length <= 16384);
  await runNoiseReferenceChecks(inspected.facts, JSON.parse(oracleBytes), inspected.factRecordSHA256, test);
  const { runResponseChecks } = await import('../tests/detectors/response.test.ts');
  const { runNoiseChecks } = await import('../tests/detectors/noise.test.ts');
  const { runBoundaryChecks } = await import('../tests/detectors/boundaries.test.ts');
  await runResponseChecks(test); await runNoiseChecks(test); await runBoundaryChecks(test);
  report.caseCount = report.checks.length; assert.equal(report.caseCount, 50);
  report.sourceHashes = Object.fromEntries(files.map(file => [file, sha(readFileSync(file))]));
  report.dependencyHashes = Object.fromEntries(dependencies.map(file => [file, sha(readFileSync(file))]));
  report.state = 'succeeded';
} catch (error) {
  report.state = 'failed';
  report.failure = { check: activeCheck, ...(typeof error?.code === 'string' && /^[A-Z0-9_]{1,80}$/.test(error.code) ? { code: error.code } : {}),
    ...(typeof error?.field === 'string' && /^[A-Za-z0-9_.]{1,100}$/.test(error.field) ? { field: error.field } : {}) };
  process.exitCode = 1;
}
save();
process.stdout.write(JSON.stringify({ state: report.state, caseCount: report.checks.length, ...(report.failure ? { failure: report.failure } : {}) }) + '\n');
