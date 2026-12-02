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
    scope: 'synthetic-software-fixture-only', exceptionMessageIncluded: false, sourceTextIncluded: false, ...overrides };
}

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
