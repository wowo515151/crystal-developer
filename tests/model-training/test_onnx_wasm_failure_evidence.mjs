import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { lstatSync, mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { before, test } from 'node:test';

const adapterUrl = new URL('../../model-pipeline/onnx-wasm-pilot/run-synthetic-adapter.mjs', import.meta.url);
const reportPath = new URL('../../model-pipeline/onnx-wasm-pilot-evidence/report.json', import.meta.url);
let adapter;

function reportSnapshot() {
  try {
    const stat = statSync(reportPath, { bigint: true });
    const sha256 = createHash('sha256').update(readFileSync(reportPath)).digest('hex');
    return { size: String(stat.size), mtimeNs: String(stat.mtimeNs), ctimeNs: String(stat.ctimeNs),
      inode: String(stat.ino), sha256 };
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

before(async () => {
  const beforeImport = reportSnapshot();
  adapter = await import(adapterUrl.href);
  assert.deepEqual(reportSnapshot(), beforeImport, 'module import must leave evidence report untouched');
});

const phases = ['startup', 'hosted-and-isolation-guard', 'private-path-validation', 'dependency-metadata-audit',
  'candidate-imports', 'synthetic-fit', 'synthetic-prediction', 'onnx-conversion', 'graph-validation',
  'private-artifact-write', 'export-report-write'];
const milestoneNames = ['isolationVerified', 'metadataAuditAttempted', 'metadataAuditCompleted', 'candidateImportsAttempted',
  'candidateImportsCompleted', 'fitAttempted', 'fitCompleted', 'predictionAttempted', 'predictionCompleted', 'conversionAttempted',
  'converterReturned', 'graphChecksStarted', 'graphChecksCompleted', 'artifactWriteAttempted', 'artifactWriteCompleted',
  'privateRowsWritten', 'exportCompleted', 'exportReportWriteAttempted'];

function validFailure(overrides = {}) {
  return { schema: 1, state: 'synthetic-export-failed', phase: 'dependency-metadata-audit', exceptionType: 'RuntimeError',
    ownTraceback: [{ file: 'onnx_wasm_synthetic_export.py', line: 154, function: 'installed_dependency_audit' }],
    milestones: Object.fromEntries(milestoneNames.map(name => [name, false])),
    scope: 'synthetic-software-fixture-only', failureCode: null, exceptionMessageIncluded: false, sourceTextIncluded: false, ...overrides };
}

const loopbackOnlyDev = 'Inter-| Receive | Transmit\n'
  + ' face |bytes packets errs drop fifo frame compressed multicast|bytes packets errs drop fifo colls carrier compressed\n'
  + '    lo: 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0\n';
const noRoutes = 'Iface Destination Gateway Flags RefCnt Use Metric Mask MTU Window IRTT\n';
const defaultRoute = noRoutes + 'eth0 00000000 0102A8C0 0003 0 0 100 00000000 0 0 0\n';

test('valid failure record retains phase, safe exception type and own frame only', () => {
  const record = validFailure();
  assert.equal(adapter.validatePythonExportFailure(record), record);
  for (const phase of phases) assert.equal(adapter.validatePythonExportFailure(validFailure({ phase })).phase, phase);
  assert.throws(() => adapter.validatePythonExportFailure(validFailure({ phase: 'unknown-phase' })));
  assert.equal(JSON.stringify(record).includes('private details'), false);
});

test('failure record rejects messages, non-first-party frames and impossible stage order', () => {
  assert.throws(() => adapter.validatePythonExportFailure(validFailure({ exceptionMessageIncluded: true })));
  assert.throws(() => adapter.validatePythonExportFailure(validFailure({ ownTraceback: [] })));
  const foreignFrame = validFailure({ ownTraceback: [{ file: 'third_party.py', line: 2, function: 'run_export' }] });
  assert.throws(() => adapter.validatePythonExportFailure(foreignFrame));
  const beforeIsolation = validFailure();
  beforeIsolation.milestones.metadataAuditAttempted = true;
  assert.throws(() => adapter.validatePythonExportFailure(beforeIsolation));
  const impossible = validFailure();
  impossible.milestones.converterReturned = true;
  assert.throws(() => adapter.validatePythonExportFailure(impossible));
  assert.throws(() => adapter.validatePythonExportFailure(validFailure({ failureCode: 'private-interface-name' })));
  for (const failureCode of ['network-interface-metadata-invalid', 'network-interfaces-present',
    'network-route-metadata-invalid', 'network-routes-present']) {
    assert.equal(adapter.validatePythonExportFailure(validFailure({ failureCode })).failureCode, failureCode);
    assert.equal(adapter.safePilotFailureCode(failureCode), failureCode);
  }
  assert.equal(adapter.safePilotFailureCode('private interface enp3s0'), 'PILOT_CHECK_FAILED');
});

test('process namespace parsers accept loopback-only and no-route metadata', () => {
  assert.deepEqual(adapter.parseProcessNetDev(loopbackOnlyDev), { interfaceCount: 1, nonLoopbackInterfaces: 0 });
  assert.deepEqual(adapter.parseProcessNetRoute(noRoutes), { ipv4Routes: 0 });
  const requested = [];
  const sources = adapter.inspectProcessNetworkNamespace(file => {
    requested.push(file);
    return file === '/proc/self/net/dev' ? loopbackOnlyDev : noRoutes;
  });
  assert.deepEqual(requested, ['/proc/self/net/dev', '/proc/self/net/route']);
  assert.equal(sources.networkInterfacesSource, '/proc/self/net/dev');
  assert.equal(sources.ipv4RoutesSource, '/proc/self/net/route');
  assert.equal(sources.interfaceCount, 1);
  assert.equal(sources.nonLoopbackInterfaces, 0);
  assert.equal(sources.ipv4Routes, 0);
  const source = readFileSync(adapterUrl, 'utf8');
  assert.equal(source.includes('/sys/class/net'), false, 'the current network namespace must be measured through procfs');
});

test('process namespace parsers fail closed for interfaces, routes and malformed metadata', () => {
  const nonLoopback = loopbackOnlyDev + '  eth0: 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0\n';
  assert.throws(() => adapter.inspectProcessNetworkNamespace(file => file.endsWith('/dev') ? nonLoopback : noRoutes),
    { message: 'network-interfaces-present' });
  assert.throws(() => adapter.inspectProcessNetworkNamespace(file => file.endsWith('/dev') ? loopbackOnlyDev : defaultRoute),
    { message: 'network-routes-present' });
  for (const malformed of ['', loopbackOnlyDev.slice(0, -1), loopbackOnlyDev.replace('Inter-', 'Inter-\u00a0'), loopbackOnlyDev.replace('0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0', '0 0')]) {
    assert.throws(() => adapter.parseProcessNetDev(malformed), { message: 'network-interface-metadata-invalid' });
  }
  for (const malformed of ['', noRoutes.slice(0, -1), noRoutes.replace('Iface', 'Iface\u00a0'), noRoutes + 'malformed\n']) {
    assert.throws(() => adapter.parseProcessNetRoute(malformed), { message: 'network-route-metadata-invalid' });
  }
});

test('fallback reads and retains only a bounded receipt under the exact private path', () => {
  const runnerTemp = mkdtempSync(path.join(os.tmpdir(), 'onnx-wasm-failure-'));
  const prior = process.env.RUNNER_TEMP;
  try {
    process.env.RUNNER_TEMP = runnerTemp;
    const privateDirectory = path.join(runnerTemp, 'crystal-onnx-wasm-run', 'private');
    mkdirSync(privateDirectory, { recursive: true });
    const record = validFailure();
    record.phase = 'onnx-conversion';
    record.milestones.isolationVerified = true;
    record.milestones.metadataAuditAttempted = true;
    record.milestones.metadataAuditCompleted = true;
    record.milestones.candidateImportsAttempted = true;
    record.milestones.candidateImportsCompleted = true;
    record.milestones.fitAttempted = true;
    record.milestones.fitCompleted = true;
    record.milestones.predictionAttempted = true;
    record.milestones.predictionCompleted = true;
    record.milestones.conversionAttempted = true;
    writeFileSync(path.join(privateDirectory, 'export-failure.json'), JSON.stringify(record), { flag: 'wx' });
    const retained = adapter.readPythonExportFailure(privateDirectory);
    assert.equal(retained.phase, 'onnx-conversion');
    assert.equal(retained.milestones.fitCompleted, true);
    assert.equal(retained.milestones.converterReturned, false);
    assert.deepEqual(adapter.readPythonExportFailure(privateDirectory), retained);
    assert.throws(() => adapter.readPythonExportFailure(path.join(runnerTemp, 'wrong')));
  } finally {
    if (prior === undefined) delete process.env.RUNNER_TEMP;
    else process.env.RUNNER_TEMP = prior;
    const cleanupRoot = path.resolve(os.tmpdir());
    const cleanupTarget = path.resolve(runnerTemp);
    assert.notEqual(cleanupTarget, cleanupRoot);
    assert.equal(path.dirname(cleanupTarget), cleanupRoot);
    assert.ok(path.basename(cleanupTarget).startsWith('onnx-wasm-failure-'));
    const cleanupStat = lstatSync(cleanupTarget);
    assert.ok(cleanupStat.isDirectory() && !cleanupStat.isSymbolicLink());
    rmSync(cleanupTarget, { recursive: true, force: true });
  }
});
