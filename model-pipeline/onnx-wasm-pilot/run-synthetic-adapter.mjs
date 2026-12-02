import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, lstatSync, mkdirSync, openSync, readFileSync, readlinkSync, readSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = fileURLToPath(new URL('../../', import.meta.url));
const policy = JSON.parse(readFileSync(path.join(repoRoot, 'model-pipeline/onnx-wasm-pilot-policy.json'), 'utf8'));
const evidenceDir = path.join(repoRoot, 'model-pipeline/onnx-wasm-pilot-evidence');
const reportPath = path.join(evidenceDir, 'report.json');
const reportLimit = policy.bounds.reportBytes;
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const maxProcNetBytes = 32 * 1024;
const networkGuardFailureCodes = ['network-interface-metadata-invalid', 'network-interfaces-present',
  'network-route-metadata-invalid', 'network-routes-present'];
const report = { schema: 1, task: 'onnx-wasm-synthetic-export-runtime-pilot', state: 'running', sourceRepository: process.env.GITHUB_REPOSITORY ?? null,
  sourceCommit: process.env.GITHUB_SHA ?? null, sourceRef: process.env.GITHUB_REF ?? null, workflowRunId: process.env.GITHUB_RUN_ID ?? null,
  workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT ?? null, sourceHashes: sourceHashes(), scope: 'synthetic-software-fixture-only', checks: [], limitations: [
    'This two-row compatibility pilot is not scientific model validation, admission, a deployment qualification, or browser evidence.',
    'The generated ONNX bytes, private feature rows, coefficients and predictions remain runner-local and are removed after execution.',
    'The official runtime WASM documentation is broad capability evidence; the exact graph is separately exercised through the pinned runtime.',
    'MAPIE calibration and uncertainty qualification are deferred and no interval coverage claim is made.'] };
const pythonFailurePhases = new Set(['startup', 'hosted-and-isolation-guard', 'private-path-validation', 'dependency-metadata-audit',
  'candidate-imports', 'synthetic-fit', 'synthetic-prediction', 'onnx-conversion', 'graph-validation', 'private-artifact-write', 'export-report-write']);
const pythonFailureMilestones = ['isolationVerified', 'metadataAuditAttempted', 'metadataAuditCompleted', 'candidateImportsAttempted',
  'candidateImportsCompleted', 'fitAttempted', 'fitCompleted', 'predictionAttempted', 'predictionCompleted', 'conversionAttempted',
  'converterReturned', 'graphChecksStarted', 'graphChecksCompleted', 'artifactWriteAttempted', 'artifactWriteCompleted',
  'privateRowsWritten', 'exportCompleted', 'exportReportWriteAttempted'];
const pythonFailureFunctions = new Set(['verify_isolated_hosted_execution', 'installed_dependency_audit',
  'validate_private_output_directory', 'run_export', 'main']);

function save() {
  mkdirSync(evidenceDir, { recursive: true });
  const bytes = Buffer.from(JSON.stringify(report, null, 2) + '\n');
  assert.ok(bytes.length <= reportLimit, 'report bound');
  writeFileSync(reportPath, bytes);
}

function invalidNetworkMetadata(code) { throw new Error(code); }

export function safePilotFailureCode(message) {
  return /^[A-Z0-9_:-]{1,64}$/.test(message) || networkGuardFailureCodes.includes(message) ? message : 'PILOT_CHECK_FAILED';
}

function boundedNetworkText(text, code) {
  if (typeof text !== 'string' || !text.endsWith('\n') || Buffer.byteLength(text, 'utf8') > maxProcNetBytes
    || /[^\x00-\x7f]/.test(text) || text.includes('\0') || text.includes('\r')) invalidNetworkMetadata(code);
  return text.split('\n').slice(0, -1);
}

export function parseProcessNetDev(text) {
  const lines = boundedNetworkText(text, 'network-interface-metadata-invalid');
  const interfaceHeader = 'face bytes packets errs drop fifo frame compressed multicast bytes packets errs drop fifo colls carrier compressed';
  if (lines.length < 3 || lines[0].replaceAll('|', ' ').trim().split(/\s+/).join(' ') !== 'Inter- Receive Transmit'
    || lines[1].replaceAll('|', ' ').trim().split(/\s+/).join(' ') !== interfaceHeader) {
    invalidNetworkMetadata('network-interface-metadata-invalid');
  }
  const names = new Set();
  for (const line of lines.slice(2)) {
    const colon = line.indexOf(':');
    if (colon < 0 || colon !== line.lastIndexOf(':')) invalidNetworkMetadata('network-interface-metadata-invalid');
    const name = line.slice(0, colon).trim();
    const values = line.slice(colon + 1).trim().split(/\s+/);
    if (!/^[A-Za-z0-9_.-]{1,15}$/.test(name) || names.has(name) || values.length !== 16
      || values.some(value => !/^\d+$/.test(value))) invalidNetworkMetadata('network-interface-metadata-invalid');
    names.add(name);
  }
  if (!names.has('lo')) invalidNetworkMetadata('network-interface-metadata-invalid');
  return { interfaceCount: names.size, nonLoopbackInterfaces: names.size - 1 };
}

export function parseProcessNetRoute(text) {
  const header = 'Iface Destination Gateway Flags RefCnt Use Metric Mask MTU Window IRTT';
  const lines = boundedNetworkText(text, 'network-route-metadata-invalid');
  if (!lines.length || lines[0].trim().split(/\s+/).join(' ') !== header) invalidNetworkMetadata('network-route-metadata-invalid');
  let count = 0;
  for (const line of lines.slice(1)) {
    const fields = line.trim().split(/\s+/);
    if (fields.length !== 11 || !/^[A-Za-z0-9_.-]{1,15}$/.test(fields[0])
      || fields.slice(1).some(value => !/^[0-9a-fA-F]{1,16}$/.test(value))) {
      invalidNetworkMetadata('network-route-metadata-invalid');
    }
    count += 1;
  }
  return { ipv4Routes: count };
}

function readProcessNetFile(file) {
  const code = file === '/proc/self/net/dev' ? 'network-interface-metadata-invalid' : 'network-route-metadata-invalid';
  if (!['/proc/self/net/dev', '/proc/self/net/route'].includes(file)) invalidNetworkMetadata('network-route-metadata-invalid');
  let descriptor;
  try {
    descriptor = openSync(file, 'r');
    const bytes = Buffer.alloc(maxProcNetBytes + 1);
    let length = 0;
    while (length < bytes.length) {
      const read = readSync(descriptor, bytes, length, bytes.length - length, null);
      if (read === 0) break;
      length += read;
    }
    if (length > maxProcNetBytes) invalidNetworkMetadata(code);
    return bytes.subarray(0, length).toString('utf8');
  } catch {
    invalidNetworkMetadata(code);
  } finally {
    if (descriptor !== undefined) closeSync(descriptor);
  }
}

// A sysfs mount can expose a different network namespace; use this process's procfs view.
// https://docs.kernel.org/5.19/networking/sysfs-tagging.html
// https://man7.org/linux/man-pages/man5/proc_pid_net.5.html
export function inspectProcessNetworkNamespace(readFile = readProcessNetFile) {
  const interfaces = parseProcessNetDev(readFile('/proc/self/net/dev'));
  if (interfaces.nonLoopbackInterfaces !== 0) invalidNetworkMetadata('network-interfaces-present');
  const routes = parseProcessNetRoute(readFile('/proc/self/net/route'));
  if (routes.ipv4Routes !== 0) invalidNetworkMetadata('network-routes-present');
  return { networkNamespaceChanged: true, networkInterfacesSource: '/proc/self/net/dev',
    interfaceCount: interfaces.interfaceCount, nonLoopbackInterfaces: interfaces.nonLoopbackInterfaces,
    ipv4RoutesSource: '/proc/self/net/route', ipv4Routes: routes.ipv4Routes };
}

function identity() {
  assert.equal(process.env.GITHUB_ACTIONS, 'true');
  assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
  assert.equal(process.env.RUNNER_OS, 'Linux');
  assert.equal(process.env.RUNNER_ARCH, 'X64');
  assert.equal(process.env.GITHUB_REPOSITORY, 'wowo515151/crystal-developer');
  assert.equal(process.env.GITHUB_EVENT_NAME, 'workflow_dispatch');
  assert.equal(process.env.GITHUB_WORKFLOW_REF,
    'wowo515151/crystal-developer/.github/workflows/onnx-wasm-synthetic-pilot.yml@refs/heads/main');
  assert.equal(process.env.HOSTED_EXECUTION_AUTHORIZED, 'true');
  assert.equal(process.env.GITHUB_REF, process.env.ONNX_PILOT_EXPECTED_REF);
  assert.match(process.env.GITHUB_SHA ?? '', /^[a-f0-9]{40}$/);
  assert.equal(process.env.GITHUB_RUN_ATTEMPT, '1');
  assert.equal(process.getuid(), Number(process.env.ONNX_PILOT_UID));
  assert.notEqual(process.getuid(), 0);
  assert.equal(process.getgid(), Number(process.env.ONNX_PILOT_GID));
  const status = readFileSync('/proc/self/status', 'utf8');
  for (const name of ['CapEff', 'CapBnd', 'CapAmb']) assert.match(status, new RegExp(`^${name}:\\s+0+$`, 'm'));
  assert.match(status, /^NoNewPrivs:\s+1$/m);
  const netns = readlinkSync('/proc/self/ns/net');
  assert.notEqual(netns, process.env.ONNX_PILOT_HOST_NETNS);
  const network = inspectProcessNetworkNamespace();
  report.runner = { environment: process.env.RUNNER_ENVIRONMENT, os: process.env.RUNNER_OS, arch: process.env.RUNNER_ARCH,
    imageOS: process.env.ImageOS ?? null, imageVersion: process.env.ImageVersion ?? null,
    node: process.version, ...network, effectiveCapabilities: '0',
    boundingCapabilities: '0', ambientCapabilities: '0', noNewPrivileges: true };
}

function readPrivateInputs(directory) {
  const resolved = path.resolve(directory);
  const expected = path.join(path.resolve(process.env.RUNNER_TEMP), policy.bounds.privateDirectoryRelative);
  assert.equal(resolved, expected);
  const privateStat = lstatSync(resolved);
  assert.ok(privateStat.isDirectory() && !privateStat.isSymbolicLink());
  const exportReport = JSON.parse(readFileSync(path.join(resolved, 'export-report.json'), 'utf8'));
  const privateValues = JSON.parse(readFileSync(path.join(resolved, 'synthetic-private.json'), 'utf8'));
  const artifact = readFileSync(path.join(resolved, 'synthetic-model.onnx'));
  assert.equal(exportReport.state, 'exported-synthetic-model-private-to-runner');
  assert.equal(exportReport.scope, 'synthetic-software-fixture-only');
  assert.ok(artifact.length > 0 && artifact.length === exportReport.artifactBytes && artifact.length <= policy.bounds.maxArtifactBytes);
  assert.equal(hash(artifact), exportReport.artifactSHA256);
  assert.equal(privateValues.rows.length, 2);
  assert.equal(privateValues.sklearnValues.length, 2);
  assert.equal(exportReport.externalData, false);
  assert.equal(exportReport.customDomains, false);
  assert.equal(exportReport.trainingInfoCount, 0);
  return { directory: resolved, exportReport, privateValues, artifact };
}

function sourceHashes() {
  const files = [
    'model-pipeline/onnx-wasm-pilot-policy.json',
    'model-pipeline/onnx-wasm-pilot-python-pins.json',
    'model-pipeline/onnx_wasm_synthetic_export.py',
    'model-pipeline/onnx_wasm_pilot_acquire.py',
    'model-pipeline/onnx-wasm-pilot/run-synthetic-adapter.mjs',
    'model-pipeline/onnx-wasm-pilot/package.json',
    'model-pipeline/onnx-wasm-pilot/package-lock.json',
    'scripts/prepare-onnx-wasm-pilot.mjs',
    'scripts/finalize-onnx-wasm-pilot.mjs',
    'scripts/acquisition.mjs',
    'scripts/bootstrap-policy.mjs',
    'tests/model-training/test_onnx_wasm_synthetic_export.py',
    'tests/model-training/test_onnx_wasm_failure_evidence.mjs',
    '.github/workflows/onnx-wasm-synthetic-pilot.yml',
    'packages/models/src/sklearn-onnx-adapter.ts',
    'packages/models/src/features.ts',
    'tests/models/fixtures.ts',
  ];
  return Object.fromEntries(files.map(file => [file, hash(readFileSync(path.join(repoRoot, file)))]));
}

export function validatePythonExportFailure(value) {
  const keys = ['schema', 'state', 'phase', 'exceptionType', 'ownTraceback', 'milestones', 'scope',
    'failureCode', 'exceptionMessageIncluded', 'sourceTextIncluded'];
  assert.ok(value && typeof value === 'object' && !Array.isArray(value));
  assert.deepEqual(Object.keys(value).sort(), [...keys].sort());
  assert.equal(value.schema, 1);
  assert.equal(value.state, 'synthetic-export-failed');
  assert.ok(pythonFailurePhases.has(value.phase));
  assert.match(value.exceptionType, /^[A-Za-z][A-Za-z0-9_]{0,63}$/);
  assert.equal(value.scope, 'synthetic-software-fixture-only');
  assert.ok(value.failureCode === null || networkGuardFailureCodes.includes(value.failureCode));
  assert.equal(value.exceptionMessageIncluded, false);
  assert.equal(value.sourceTextIncluded, false);
  assert.ok(Array.isArray(value.ownTraceback) && value.ownTraceback.length > 0 && value.ownTraceback.length <= 8);
  for (const frame of value.ownTraceback) {
    assert.deepEqual(Object.keys(frame).sort(), ['file', 'function', 'line']);
    assert.equal(frame.file, 'onnx_wasm_synthetic_export.py');
    assert.ok(Number.isInteger(frame.line) && frame.line > 0 && frame.line <= 2048);
    assert.ok(pythonFailureFunctions.has(frame.function));
  }
  assert.ok(value.milestones && typeof value.milestones === 'object' && !Array.isArray(value.milestones));
  assert.deepEqual(Object.keys(value.milestones).sort(), [...pythonFailureMilestones].sort());
  assert.ok(Object.values(value.milestones).every(item => typeof item === 'boolean'));
  const m = value.milestones;
  for (const [later, earlier] of [['metadataAuditAttempted', 'isolationVerified'],
    ['metadataAuditCompleted', 'metadataAuditAttempted'],
    ['candidateImportsAttempted', 'isolationVerified'], ['candidateImportsAttempted', 'metadataAuditCompleted'],
    ['candidateImportsCompleted', 'candidateImportsAttempted'], ['fitAttempted', 'candidateImportsCompleted'],
    ['fitCompleted', 'fitAttempted'], ['predictionAttempted', 'fitCompleted'], ['predictionCompleted', 'predictionAttempted'],
    ['conversionAttempted', 'predictionCompleted'], ['converterReturned', 'conversionAttempted'],
    ['graphChecksStarted', 'converterReturned'], ['graphChecksCompleted', 'graphChecksStarted'],
    ['artifactWriteAttempted', 'graphChecksCompleted'], ['artifactWriteCompleted', 'artifactWriteAttempted'],
    ['privateRowsWritten', 'artifactWriteCompleted'], ['exportCompleted', 'privateRowsWritten'],
    ['exportReportWriteAttempted', 'exportCompleted']]) {
    assert.ok(!m[later] || m[earlier], `milestone order: ${later}`);
  }
  return value;
}

export function readPythonExportFailure(privateDirectory) {
  const expected = path.join(path.resolve(process.env.RUNNER_TEMP), policy.bounds.privateDirectoryRelative);
  const directory = path.resolve(privateDirectory);
  assert.equal(directory, expected);
  const dirStat = lstatSync(directory);
  assert.ok(dirStat.isDirectory() && !dirStat.isSymbolicLink());
  const filename = path.join(directory, 'export-failure.json');
  let stat;
  try { stat = lstatSync(filename); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  assert.ok(stat.isFile() && !stat.isSymbolicLink() && stat.size <= 8192);
  return validatePythonExportFailure(JSON.parse(readFileSync(filename, 'utf8')));
}

function verifyAcquisitionEvidence() {
  const temp = path.resolve(process.env.ONNX_PILOT_TEMP);
  assert.equal(path.dirname(temp), path.resolve(process.env.RUNNER_TEMP));
  assert.equal(path.basename(temp), 'crystal-onnx-wasm-run');
  const pinsBytes = readFileSync(path.join(repoRoot, 'model-pipeline/onnx-wasm-pilot-python-pins.json'));
  const pins = JSON.parse(pinsBytes);
  const wheelReceipt = JSON.parse(readFileSync(path.join(temp, 'wheel-acquisition.json'), 'utf8'));
  assert.equal(wheelReceipt.state, 'verified-fixed-wheelhouse');
  assert.equal(wheelReceipt.pinsSHA256, hash(pinsBytes));
  assert.equal(wheelReceipt.count, pins.wheels.length);
  assert.equal(wheelReceipt.bytes, pins.totalBytes);
  const observedWheels = [...wheelReceipt.wheels].sort((a, b) => a.name.localeCompare(b.name));
  assert.deepEqual(observedWheels, pins.wheels.map(item => ({ name: item.name, version: item.version,
    bytes: item.bytes, sha256: item.sha256 })).sort((a, b) => a.name.localeCompare(b.name)));

  const lockBytes = readFileSync(path.join(repoRoot, 'model-pipeline/onnx-wasm-pilot/package-lock.json'));
  const nodeReceipt = JSON.parse(readFileSync(path.join(process.env.ONNX_PILOT_NODE_ROOT, 'install-receipt.json'), 'utf8'));
  assert.equal(nodeReceipt.state, 'private-locked-node-runtime-staged');
  assert.equal(nodeReceipt.lockBytes, lockBytes.length);
  assert.equal(nodeReceipt.lockSHA256, hash(lockBytes));
  assert.equal(nodeReceipt.packageCount, 18);
  assert.equal(nodeReceipt.scriptsExecuted, false);
  assert.equal(nodeReceipt.packageCodeImportedDuringInstall, false);
  assert.deepEqual(nodeReceipt.packageWithInstallScript, ['node_modules/protobufjs@7.6.6']);
  assert.ok(nodeReceipt.packages.every(item => item.license && item.license !== 'UNKNOWN_REQUIRES_REVIEW'
    && item.resolved.startsWith('https://registry.npmjs.org/')));
  return { python: wheelReceipt, javascript: { packageCount: nodeReceipt.packageCount,
    lockBytes: nodeReceipt.lockBytes, lockSHA256: nodeReceipt.lockSHA256, packageWithInstallScript: nodeReceipt.packageWithInstallScript,
    scriptsExecuted: false, packageCodeImportedDuringInstall: false,
    retainedLicenseBytes: nodeReceipt.retainedLicenseBytes,
    licenseInventory: nodeReceipt.licenseInventory,
    packages: nodeReceipt.packages.map(({ location, version, license, integrity }) => ({ location, version, license, integrity })) } };
}

async function main() {
  if (process.argv[2] === '--record-unavailable') {
    const code = process.env.ONNX_PILOT_FAILURE_CODE;
    assert.match(code ?? '', /^[A-Z0-9_:-]{1,64}$/);
    const executionStatus = process.env.ONNX_PILOT_THIRD_PARTY_EXECUTION_STATUS;
    assert.ok(['not-started', 'unknown'].includes(executionStatus));
    report.state = 'inconclusive-before-complete-report';
    let exporterFailure = null;
    try {
      if (process.env.ONNX_PILOT_PRIVATE_DIR) exporterFailure = readPythonExportFailure(process.env.ONNX_PILOT_PRIVATE_DIR);
    } catch {
      report.failureMetadataState = 'invalid-or-unreadable';
    }
    if (exporterFailure) {
      report.state = 'failed-python-export-in-isolated-step';
      report.exporterFailure = exporterFailure;
      report.failure = { code, thirdPartyExecutionStatus: 'unknown', pythonExporterEntered: true,
        phase: exporterFailure.phase, exceptionType: exporterFailure.exceptionType,
        networkGuardFailureCode: exporterFailure.failureCode,
        candidateImportsAttempted: exporterFailure.milestones.candidateImportsAttempted,
        fitCompleted: exporterFailure.milestones.fitCompleted,
        converterReturned: exporterFailure.milestones.converterReturned,
        exportCompleted: exporterFailure.milestones.exportCompleted };
      report.checks.push({ name: 'python-candidate-library-imports',
        state: exporterFailure.milestones.candidateImportsAttempted ? 'attempted' : 'not-attempted' });
    } else {
      report.failure = { code, thirdPartyExecutionStatus: executionStatus };
      report.checks.push({ name: 'third-party-code-import-or-execution', state: executionStatus });
    }
    save();
    return;
  }
  let input;
  try {
    identity();
    const acquisition = verifyAcquisitionEvidence();
    const started = process.hrtime.bigint();
    input = readPrivateInputs(process.env.ONNX_PILOT_PRIVATE_DIR);
    const ortLoader = path.join(process.env.ONNX_PILOT_NODE_ROOT, 'ort-loader.mjs');
    const wasmDirectory = path.join(process.env.ONNX_PILOT_NODE_ROOT, 'node_modules/onnxruntime-web/dist');
    assert.ok(path.resolve(ortLoader).startsWith(path.resolve(process.env.RUNNER_TEMP) + path.sep));
    assert.ok(path.resolve(wasmDirectory).startsWith(path.resolve(process.env.RUNNER_TEMP) + path.sep));
    assert.ok(existsSync(ortLoader) && existsSync(wasmDirectory));

    // Importing acquired runtime code happens only after standard hosted identity,
    // no-capability state, and a route-less private network namespace are proven.
    const { default: ort } = await import(pathToFileURL(ortLoader).href);
    const runtimeVersion = ort.env?.versions?.web;
    assert.equal(runtimeVersion, '1.31.1');
    ort.env.wasm.numThreads = 1;
    ort.env.wasm.wasmPaths = path.resolve(wasmDirectory) + path.sep;

    const [{ fixture, candidate }, contracts, fraction, rational, features, adapter, coefficients, manifestApi] = await Promise.all([
      import('../../tests/models/fixtures.ts'),
      import('../../packages/contracts/generated/validators.mjs'),
      import('fraction.js'),
      import('../../packages/core/src/rational.ts'),
      import('../../packages/models/src/features.ts'),
      import('../../packages/models/src/sklearn-onnx-adapter.ts'),
      import('../../packages/models/src/coefficients.ts'),
      import('../../packages/models/src/manifest.ts'),
    ]);
    const hashText = async text => hash(Buffer.from(text, 'utf8'));
    const services = { contracts: { ...contracts, elements: JSON.parse(readFileSync(path.join(repoRoot,
      'packages/contracts/schemas/v1/Element.schema.json'), 'utf8')).enum },
      createArithmetic: () => new rational.RationalArithmetic(fraction.default) };
    const fixtureData = await fixture(hashText), model = await fixtureData.admit();
    const table = await fixtureData.authority.admitTable(fixtureData.tableText);
    const firstInput = candidate();
    const secondInput = structuredClone(firstInput);
    secondInput.composition.id += '-ratio-3-to-1';
    secondInput.composition.elements[0].amount = '3';
    secondInput.conditions.temperatureK = 310;
    const nativeFeatures = [];
    for (const raw of [firstInput, secondInput]) {
      const item = await features.prepareHypotheticalFeatures(model, raw,
        { contracts: services.contracts, arithmetic: services.createArithmetic() }, table);
      assert.equal(item.status, 'prepared');
      nativeFeatures.push(item);
    }
    const featureRows = nativeFeatures.map(item => features.featuresData(model, item).values);
    const featureMaxAbsError = Math.max(...featureRows.flatMap((row, r) => row.map((value, c) => Math.abs(value - input.privateValues.rows[r][c]))));
    assert.ok(featureMaxAbsError <= 1e-7);

    const manifest = fixtureData.manifest;
    const runtimeEvidenceText = [
      'https://onnxruntime.ai/docs/tutorials/web/',
      'Official ONNX Runtime Web documentation identifies WASM as CPU and states all ONNX operators are supported by WASM.',
      `onnxruntime-web=${runtimeVersion}`,
      JSON.stringify(input.exportReport.opsets), JSON.stringify(input.exportReport.operators),
    ].join('\n');
    const capabilityEvidenceSHA256 = hash(Buffer.from(runtimeEvidenceText, 'utf8'));
    const domains = input.exportReport.opsets.map(opset => ({ domain: opset.domain, version: opset.version,
      operators: input.exportReport.operators.filter(operator => operator.domain === opset.domain).map(operator => operator.name) }));
    // An exporter may retain an imported opset whose domain has no graph nodes.
    // The adapter still checks every actual operator against its imported version.
    assert.ok(domains.length > 0);
    const capabilities = { runtime: 'onnxruntime-web', version: runtimeVersion, executionProvider: 'wasm',
      evidenceSHA256: capabilityEvidenceSHA256, tensorTypes: ['float32'], domains };
    const sidecar = {
      schemaVersion: 1, id: 'pack:synthetic-linearregression-wasm', version: '1.0.0', sourceModelSHA256: model.sha256,
      sourceManifestSHA256: await hashText(manifestApi.canonical(manifest)), featureSHA256: manifest.features.sha256,
      splitSHA256: manifest.training.split.sha256, datasetSHA256s: manifest.training.datasets.map(item => item.sha256),
      artifact: { sha256: input.exportReport.artifactSHA256, bytes: input.exportReport.artifactBytes },
      input: { name: input.exportReport.input.name, dtype: 'float32', layout: 'batch-major', preprocessing: 'manifest-standardized-v1',
        featureIds: manifest.features.specs.map(feature => feature.id) },
      outputs: { name: input.exportReport.output.name, dtype: 'float32', layout: 'batch-major',
        ids: manifest.outputs.map(item => item.id), units: manifest.outputs.map(item => item.unit) },
      exporter: { name: 'sklearn-onnx', version: input.exportReport.skl2onnx, opsetImports: input.exportReport.opsets,
        operators: input.exportReport.operators, capabilityEvidenceSHA256 },
      runtime: { name: 'onnxruntime-web', version: runtimeVersion, executionProvider: 'wasm' },
      rights: { weights: 'permitted', data: 'permitted', features: 'permitted' }, uncertainty: 'source-manifest-only',
    };
    const hashBytes = async bytes => hash(Buffer.from(bytes));
    const parsed = await adapter.validateSklearnOnnxPack(sidecar, model, input.artifact, hashBytes, capabilities);
    const runtime = { name: 'onnxruntime-web', version: runtimeVersion, executionProvider: 'wasm', capabilityEvidenceSHA256,
      Tensor: ort.Tensor, InferenceSession: ort.InferenceSession };
    const runtimeStarted = process.hrtime.bigint();
    const diagnostic = await adapter.runSklearnOnnxPackDiagnostic(parsed, model, input.artifact, nativeFeatures, runtime, hashBytes);
    const inferenceMs = Number(process.hrtime.bigint() - runtimeStarted) / 1e6;
    assert.equal(diagnostic.status, 'diagnostic-unqualified');
    assert.equal(diagnostic.deployment.provider, 'wasm');
    const native = await coefficients.evaluateAffine(model, nativeFeatures);
    assert.equal(native.length, 2);
    const nativeValues = native.map(row => { assert.equal(row.status, 'predicted'); return row.outputs[0].value; });
    const outputMaxAbsError = Math.max(...diagnostic.values.map((row, i) => Math.max(
      Math.abs(row[0] - input.privateValues.sklearnValues[i]), Math.abs(row[0] - nativeValues[i]))));
    assert.ok(outputMaxAbsError <= policy.syntheticCase.frozenFloat32ParityTolerance);
    assert.ok(Number.isFinite(inferenceMs) && inferenceMs <= policy.bounds.runtimeWallSeconds * 1000);

    report.state = 'completed-synthetic-compatibility-pilot';
    report.sourceHashes = sourceHashes();
    const wheelPins = JSON.parse(readFileSync(path.join(repoRoot, 'model-pipeline/onnx-wasm-pilot-python-pins.json'), 'utf8'));
    report.packages = { python: { numpy: input.exportReport.numpy, scipy: input.exportReport.scipy,
      scikitLearn: input.exportReport.scikitLearn, skl2onnx: input.exportReport.skl2onnx, onnx: input.exportReport.onnx,
      joblib: '1.5.3', threadpoolctl: '3.8.0', mlDtypes: '0.7.0', protobuf: '7.36.2', typingExtensions: '4.15.0' },
      javascript: { onnxruntimeWeb: runtimeVersion, provider: 'wasm', wasmThreads: 1, node: process.version } };
    report.pythonWheelClosure = { count: wheelPins.wheels.length, totalBytes: wheelPins.totalBytes,
      pinsSHA256: hash(readFileSync(path.join(repoRoot, 'model-pipeline/onnx-wasm-pilot-python-pins.json'))),
      reusedApprovedWheelPairs: ['numpy 2.2.6', 'scipy 1.15.3'],
      packageVersions: Object.fromEntries(wheelPins.wheels.map(item => [item.name, item.version])),
      declaredLicenses: Object.fromEntries(wheelPins.wheels.map(item => [item.name, item.license])) };
    report.acquisitionReceipts = acquisition;
    report.dependencyAudit = input.exportReport.dependencyAudit;
    report.model = { scope: input.exportReport.scope, bytes: input.exportReport.artifactBytes,
      sha256: input.exportReport.artifactSHA256, inputType: input.exportReport.input.type, outputType: input.exportReport.output.type,
      irVersion: input.exportReport.irVersion, opsets: input.exportReport.opsets, operators: input.exportReport.operators,
      externalData: false, customDomains: false };
    report.compatibility = { adapter: 'existing runSklearnOnnxPackDiagnostic', featureRows: 2,
      featureMaxAbsError, outputMaxAbsError, absoluteTolerance: policy.syntheticCase.frozenFloat32ParityTolerance,
      allRowsWithinTolerance: true, uncertainty: 'unknown', scientificAdmission: false,
      operatorCapabilityEvidence: 'official ONNX Runtime Web WASM docs plus successful exact pinned-runtime session execution',
      operatorCapabilitySource: 'https://onnxruntime.ai/docs/tutorials/web/' };
    report.measurements = { pythonExportWallMs: input.exportReport.elapsedMs, wasmSessionAndInferenceMs: Number(inferenceMs.toFixed(3)),
      nodeProcessMaxRSSKiB: process.resourceUsage().maxRSS, nodeJsHeapUsedBytes: process.memoryUsage().heapUsed };
    report.checks.push({ name: 'native-standardized-features-match-synthetic-export-inputs', state: 'passed' },
      { name: 'actual-ort-web-wasm-output-matches-sklearn-and-native-fixture', state: 'passed' },
      { name: 'adapter-remains-diagnostic-unqualified', state: 'passed' });
  } catch (error) {
    report.state = 'failed';
    const message = error && typeof error === 'object' && 'message' in error ? String(error.message) : '';
    report.failure = { code: safePilotFailureCode(message) };
    process.exitCode = 1;
  } finally {
    if (input?.directory) {
      let removed = true;
      for (const name of ['synthetic-model.onnx', 'synthetic-private.json', 'export-report.json']) {
        try { rmSync(path.join(input.directory, name), { force: true }); } catch { removed = false; }
      }
      report.cleanup = { modelAndPrivateRowsRemoved: removed };
      if (!removed) { report.state = 'failed'; process.exitCode = 1; }
    }
    save();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main();
}
