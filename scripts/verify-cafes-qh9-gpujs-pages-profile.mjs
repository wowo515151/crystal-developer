import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDefault = fileURLToPath(new URL('../', import.meta.url));
const profilePath = 'solver-pipeline/hosted-cafes-qh9-gpujs-pages/profile.json';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const gitBlob = bytes => createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
export const requiredPaths = Object.freeze([
  'LICENSE', 'THIRD_PARTY_NOTICES',
  'dataviewer/index.html', 'dataviewer/solvers/index.html', 'dataviewer/solvers/app.mjs',
  'dataviewer/solvers/registry.mjs', 'dataviewer/solvers/public-runtime-availability.mjs',
  'dataviewer/solvers/adapter-contract.mjs',
  'dataviewer/solvers/solver-export.mjs',
  'dataviewer/solvers/solver-result-copy.mjs',
  'dataviewer/solvers/adapters/molstar-view-contract.mjs',
  'scripts/audit-cafes-worker-trace.mjs',
  'tests/cafes-grid-receipt.test.mjs', 'tests/cafes-pages-route.test.mjs',
  'scripts/version-dataviewer-assets.mjs',
  'scripts/check-cafes-pages-launch.mjs', 'scripts/check-public-full-profile-browser.mjs',
  'dataviewer/solvers/adapters/cafes-qh9-orbital-gpujs-adapter.mjs',
  'dataviewer/solvers/adapters/cafes-qh9-benchmark-evidence.mjs',
  'dataviewer/solvers/adapters/browser-worker-capacity.mjs',
  'dataviewer/solvers/adapters/gpujs-qh9-orbital-host.mjs',
  'dataviewer/solvers/adapters/gpujs-qh9-orbital-worker.js',
  'dataviewer/orbitals/library.mjs', 'dataviewer/orbitals/volume.mjs',
  'dataviewer/orbitals/stored-gaussian.mjs', 'dataviewer/orbitals/stored-qh9.mjs',
  'dataviewer/clients/iochem-spatial.mjs', 'dataviewer/clients/cafes-spatial-catalogue.mjs',
  'packages/runner/src/scheduler.ts',
  'scripts/build-dataviewer-site.mjs', 'scripts/build-cafes-spatial-library.mjs',
  'scripts/public-electronic-rights-projection.mjs', 'scripts/stage-dataviewer-selected-solvers.mjs',
  'scripts/check-public-dataviewer-source-origin.mjs',
  'electronic-pipeline/fixtures/cafes-qm9/NOTICE.md',
  'electronic-pipeline/fixtures/cafes-qm9/catalogue/catalogue.json',
  'electronic-pipeline/fixtures/cafes-qm9/catalogue/stage-report.json',
  'electronic-pipeline/fixtures/cafes-qm9/catalogue/payloads/qm9_000001__frame-000217.json.gz',
  'electronic-pipeline/fixtures/cafes-qm9/catalogue/payloads/qm9_000002__frame-000226.json.gz',
]);

function fail(message) { throw new Error(`CAFES-QH9 GPU Pages profile: ${message}`); }
function readRegular(root, relative) {
  if (typeof relative !== 'string' || relative.split('/').some(part => !part || part === '.' || part === '..') ||
      path.posix.isAbsolute(relative) || relative.includes('\\')) fail('unsafe file path');
  const absolute = path.resolve(root, ...relative.split('/'));
  const target = realpathSync(absolute), local = path.relative(root, target);
  if (!local || local === '..' || local.startsWith('..' + path.sep) || path.isAbsolute(local)) fail('file escaped source root');
  const stat = lstatSync(absolute);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) fail(`not a regular single-link file: ${relative}`);
  return readFileSync(absolute);
}

function includesOnce(text, literal, label) {
  const first = text.indexOf(literal);
  if (first < 0 || text.indexOf(literal, first + literal.length) >= 0) fail(`missing or ambiguous ${label}`);
}

export function verifyCafesQh9GpuPagesProfile(root = rootDefault) {
  root = realpathSync(root);
  const profile = JSON.parse(readRegular(root, profilePath).toString('utf8'));
  if (profile.version !== 1 || profile.scope !== 'dataviewer-pages-cafes-qh9-gpujs-static-closure' ||
      !/^[a-f0-9]{40}$/.test(profile.sourceBase) || !Array.isArray(profile.files)) fail('profile identity');
  if (profile.files.length !== requiredPaths.length || profile.files.map(item => item.path).join('\n') !== [...requiredPaths].sort().join('\n'))
    fail('file list differs from reviewed closure');
  for (const item of profile.files) {
    if (Object.keys(item).sort().join(',') !== 'bytes,gitBlob,path,sha256' || !Number.isSafeInteger(item.bytes) ||
        item.bytes < 1 || !/^[a-f0-9]{40}$/.test(item.gitBlob) || !/^[a-f0-9]{64}$/.test(item.sha256)) fail('invalid file pin');
    const bytes = readRegular(root, item.path);
    if (bytes.length !== item.bytes || sha256(bytes) !== item.sha256 || gitBlob(bytes) !== item.gitBlob) fail(`file pin mismatch: ${item.path}`);
  }

  const byPath = new Map(profile.files.map(item => [item.path, readRegular(root, item.path)]));
  const text = relative => byPath.get(relative).toString('utf8');
  const html = text('dataviewer/index.html');
  const solverHtml = text('dataviewer/solvers/index.html');
  const app = text('dataviewer/solvers/app.mjs');
  const registry = text('dataviewer/solvers/registry.mjs');
  const storedQh9 = text('dataviewer/orbitals/stored-qh9.mjs');
  const adapter = text('dataviewer/solvers/adapters/cafes-qh9-orbital-gpujs-adapter.mjs');
  const benchmarkEvidence = text('dataviewer/solvers/adapters/cafes-qh9-benchmark-evidence.mjs');
  const adapterContract = text('dataviewer/solvers/adapter-contract.mjs');
  const host = text('dataviewer/solvers/adapters/gpujs-qh9-orbital-host.mjs');
  const capacity = text('dataviewer/solvers/adapters/browser-worker-capacity.mjs');
  includesOnce(host, "import { runBrowserWorkerUntilSettled } from './browser-worker-capacity.mjs';", 'shared worker broker');
  includesOnce(host, "scheduler.scheduleTracked(active => {\n    timing?.grant(active);\n    return runBrowserWorkerUntilSettled('cafes-qh9-orbital', active, runUntilCleanup)", 'orbital lease inside scheduler');
  includesOnce(host, 'new Worker(', 'single worker constructor');
  for (const needle of ["'cafes-qh9-orbital'", 'const capacity = 2;', 'const maxQueued = 64;',
    'const lease = await acquireBrowserWorkerSlot(owner, signal);', 'return await work(signal);', 'lease.release();'])
    if (!capacity.includes(needle)) fail('missing shared admission binding ' + needle);
  const worker = text('dataviewer/solvers/adapters/gpujs-qh9-orbital-worker.js');
  const library = text('dataviewer/orbitals/library.mjs');
  const build = text('scripts/build-dataviewer-site.mjs');
  const stage = text('scripts/stage-dataviewer-selected-solvers.mjs');
  includesOnce(html, '<script type="module" src="./app.mjs"></script>', 'DataViewer module entry');
  includesOnce(solverHtml, '<script type="module" src="./app.mjs"></script>', 'solver route module entry');
  if (profile.entryPath !== 'dataviewer/solvers/index.html') fail('solver entry path');
  for (const needle of ["params.get('solver') === id", "params.get('optIn') === 'cafes-qh9-gpujs'", 'enableCafesGpuOrbital'])
    if (!app.includes(needle)) fail(`missing explicit opt-in route binding ${needle}`);
  for (const needle of ["id:'cafes-qh9-rhf-mo-gpujs'", "./adapters/cafes-qh9-orbital-gpujs-adapter.mjs", 'sourceIndex:1'])
    if (!registry.includes(needle)) fail(`missing registry binding ${needle}`);
  for (const needle of ["'stored-qh9-rhf-mo'", 'field.evaluator.sourceSampleId===selection.sampleId',
    'field.evaluator.sourceIndex===selection.sourceIndex', 'normalizeCafesQh9BenchmarkSelection(input)',
    'freshStoredPayload:true', 'sameGrid(cpu.grid,gpu.grid)', "'../orbitals/library.json'"])
    if (!adapter.includes(needle)) fail(`missing retained field binding ${needle}`);
  for (const needle of ['site-release.json', 'site-inventory.json', 'payloadBeforeSiteMetadata',
    'gpujs-qh9-orbital-worker.js', 'inventoryBindsRelease', 'verifyAsset', 'physicalDeviceIdentityConfirmed'])
    if (!benchmarkEvidence.includes(needle)) fail(`missing deployed evidence binding ${needle}`);
  if (!adapter.includes('cafesGpuPairedQualification:1') || !adapterContract.includes('allowCafesGpuPairedQualification'))
    fail('missing exact route/schema gate for nested qualification readback');
  for (const needle of ["new URL('./gpujs-qh9-orbital-worker.js', import.meta.url)",
    'maxQueued: 2', 'timeoutMs: 30000', "setTimeout(() => quarantineHost('GPUJS_CLEANUP'), 30000)"])
    if (!host.includes(needle)) fail(`missing bounded host behavior ${needle}`);
  for (const needle of ["powerPreference: 'low-power'", 'requestIntelAdapter', 'fallback !== false',
    'if (!selectedAdapters.has(this))', 'if (!await navigator.gpu.requestAdapter())',
    "./gpujs-runtime/gpu-browser.min.js", "mode: 'webgpu'", 'dispatchWorkgroups',
    'GPUQueue.prototype', 'GPUBuffer.prototype', 'hardwareGainEligible: false', 'fallbackAdapterStatus', 'reported-fallback'])
    if (!worker.includes(needle)) fail(`missing worker runtime binding ${needle}`);
  for (const needle of ["['gansu-rhf-host.mjs', 'gpujs-matmul-host.mjs', 'gpujs-qh9-orbital-host.mjs'",
    'dataviewer/solvers/adapters/gpujs-runtime', '640175', '2d3f0ab784b8c667cab83854bd480a6ea950125d'])
    if (!stage.includes(needle)) fail(`missing existing pinned runtime stage ${needle}`);
  for (const needle of ["cpSync(path.join(root, 'dataviewer'), path.join(dist, 'dataviewer'), { recursive: true",
    'stageDataViewerSelectedSolvers(dist)', 'buildCafesSpatialLibrary({'])
    if (!build.includes(needle)) fail(`missing Pages package path ${needle}`);
  for (const needle of ['qm9_000001:frame-000217', 'sourceIndex:1'])
    if (!registry.includes(needle))
      fail(`missing static workload selection ${needle}`);
  if (!app.includes('qm9_000002:frame-000226') || !solverHtml.includes('cafes-gpu-two-sample'))
    fail('missing explicit second-sample benchmark control');
  if (!storedQh9.includes("valueUnits: 'bohr^-3/2'")) fail('orbital amplitude units');

  const catalogue = JSON.parse(text('electronic-pipeline/fixtures/cafes-qm9/catalogue/catalogue.json'));
  const report = JSON.parse(text('electronic-pipeline/fixtures/cafes-qm9/catalogue/stage-report.json'));
  if (catalogue.license !== 'CC BY 4.0' || catalogue.doi !== '10.5281/zenodo.23068308' ||
      report.license !== catalogue.license || report.doi !== catalogue.doi) fail('retained source rights binding');
  const samples = profile.selection?.samples;
  if (!Array.isArray(samples) || samples.length !== 2 ||
      samples.map(item=>item.sampleId).join(',') !== 'qm9_000001:frame-000217,qm9_000002:frame-000226' ||
      samples.some(item=>item.sourceIndex!==1)) fail('selection allowlist');
  for (const selected of samples) {
    const source = catalogue.samples.find(row => row.sample_id === selected.sampleId);
    const staged = report.payloads.find(row => row.sampleId === selected.sampleId);
    if (!source || source.status !== 'retained' || !staged || selected.sourceIndex !== 1 ||
        selected.formula !== source.formula || selected.formula !== staged.formula ||
        selected.basisFunctions !== staged.basisFunctions || selected.molecularOrbitalCount !== staged.molecularOrbitalCount ||
        selected.sourceIndex > staged.molecularOrbitalCount || staged.basisFunctions !== staged.molecularOrbitalCount ||
        selected.geometryFrameSHA256 !== staged.geometryFrameSHA256 || selected.payloadPath !==
          `electronic-pipeline/fixtures/cafes-qm9/catalogue/${staged.artifact}` ||
        selected.payloadSHA256 !== staged.gzipSHA256 || selected.payloadBytes !== staged.gzipBytes ||
        selected.sourceRecordSHA256 !== staged.rawSHA256 || selected.sourceRecordBytes !== staged.rawBytes)
      fail(`retained selection mismatch: ${selected.sampleId}`);
  }
  const notice = text('electronic-pipeline/fixtures/cafes-qm9/NOTICE.md');
  if (!notice.includes('Tenghui Li and Chong Sun') || !notice.includes('CC BY 4.0') ||
      !notice.includes('10.5281/zenodo.23068308') || !text('THIRD_PARTY_NOTICES').includes('individual terms'))
    fail('rights notices');

  const runtimePins = [
    ['dataviewer/solvers/adapters/gpujs-runtime/gpu-browser.min.js','https://raw.githubusercontent.com/gpujs/gpu.js/95c1d6922e8f14f1a9693193c9efe69cfd58dd48/dist/gpu-browser.min.js',640175,'2d3f0ab784b8c667cab83854bd480a6ea950125d'],
    ['dataviewer/solvers/adapters/gpujs-runtime/GPU.js-LICENSE.txt','https://raw.githubusercontent.com/gpujs/gpu.js/95c1d6922e8f14f1a9693193c9efe69cfd58dd48/LICENSE',1072,'80c99b25ca870d3524d594007bdccbbd9816cbfb'],
    ['dataviewer/solvers/adapters/gpujs-runtime/Acorn-LICENSE.txt','https://raw.githubusercontent.com/acornjs/acorn/3c6a5a98e8c6dcefef391e6114cc7e64657979d3/acorn/LICENSE',1099,'9d71cc63a35e7d878787e5159b5b163739486220'],
    ['dataviewer/solvers/adapters/gpujs-runtime/gl-wiretap-NOTICE.txt','https://raw.githubusercontent.com/gpujs/gpu.js/95c1d6922e8f14f1a9693193c9efe69cfd58dd48/src/vendor/gl-wiretap.js',17117,'c666c555aeebfb1c7c4039fe16c2839850d1af41'],
    ['dataviewer/solvers/adapters/gpujs-runtime/gl-wiretap-LICENSE.txt','https://raw.githubusercontent.com/robertleeplummerjr/gl-wiretap/442209dbe8db124d966cc1b03728fb5e9bd6359d/LICENSE',1071,'75886b8d48a3282306bd72363a563c76a6a035eb'],
  ].map(([path,url,bytes,gitBlob])=>({path,url,bytes,gitBlob}));
  if (JSON.stringify(profile.runtimeInputs) !== JSON.stringify(runtimePins)) fail('existing hosted GPU.js asset pins changed');
  const gpuBase = 'https://raw.githubusercontent.com/gpujs/gpu.js/95c1d6922e8f14f1a9693193c9efe69cfd58dd48/';
  for (const {url,bytes,gitBlob:blob} of runtimePins) {
    const sourceUrlIsPresent = stage.includes(url) || (url.startsWith(gpuBase) &&
      stage.includes(`const gpu = '${gpuBase}'`) && stage.includes(`gpu + '${url.slice(gpuBase.length)}'`));
    if (!sourceUrlIsPresent || !stage.includes(String(bytes)) || !stage.includes(blob)) fail('stager does not preserve every exact runtime pin');
  }

  if (profile.selection?.solverId !== 'cafes-qh9-rhf-mo-gpujs' ||
      profile.selection?.exactQuery !== '?solver=cafes-qh9-rhf-mo-gpujs&optIn=cafes-qh9-gpujs') fail('route selection identity');
  const budget = profile.budgets;
  if (!budget || budget.maxVoxels !== 35000 || budget.maxBasisFunctions !== 256 || budget.maxBatchRows !== 2048 ||
      budget.maxGpuInputF32Bytes !== (2048 * 256 + 256) * 4 || budget.maxPinnedRuntimeBytes !== 660534 ||
      budget.maxSelectedIndices !== 32 || budget.schedulerConcurrency !== 1 || budget.schedulerQueue !== 2 ||
      budget.workerTimeoutMs !== 30000 || budget.cleanupQuarantineMs !== 30000 || budget.typedChainTimeoutMs !== 120000 ||
      budget.hardwareGainEligible !== false || budget.scientificAccuracy !== 'not-qualified') fail('budget or evidence boundary');
  const workflow = textFromDisk(root, '.github/workflows/dataviewer-pages.yml');
  for (const needle of ['name: DataViewer tested GitHub Pages release', 'on:\n  workflow_dispatch:', "node-version: '24.22.3'", 'permissions: {}',
    "vars.HOSTED_EXECUTION_AUTHORIZED == 'true'", "vars.CAMPAIGN_DEPLOYMENT_HOLD != 'true'"])
    if (!workflow.includes(needle)) fail(`Pages workflow guard missing: ${needle}`);
  return Object.freeze({ profile: profilePath, fileCount: profile.files.length, selectedSamples: samples.length,
    runtimeInputs: runtimePins.length, maxVoxels: budget.maxVoxels, maxBatchRows: budget.maxBatchRows,
    workflowIdentity: 'workflow_dispatch; permissions empty; existing authorization and deployment-hold gates retained',
    solverExecuted: false, workerExecuted: false, archiveDecoded: false });
}

function textFromDisk(root, relative) { return readRegular(root, relative).toString('utf8'); }

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { console.log(JSON.stringify(verifyCafesQh9GpuPagesProfile())); }
  catch (error) { console.error(error.message); process.exitCode = 1; }
}
