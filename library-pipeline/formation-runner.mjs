import { mkdirSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { runHostedLibraryFormation } from './formation-training.mjs';

const reportPath = path.join('formation-ml-evidence', 'report.json');
const bridgePath = path.join(process.cwd(), 'library-pipeline', 'formation-bridge.py');
const maxReportBytes = 2 * 1024 * 1024;
const safeDigest = value => createHash('sha256').update(value).digest('hex');
const safeCode = value => typeof value === 'string' && /^[A-Z0-9_]{1,64}$/.test(value) ? value : null;
let sourceInfo = null;
let report = { schema: 1, kind: 'hosted-n-chalcogen-library-formation-development', state: 'starting',
  sourceRepository: process.env.GITHUB_REPOSITORY ?? null, sourceCommit: process.env.GITHUB_SHA ?? null,
  sourceRef: process.env.GITHUB_REF ?? null, workflowRunId: process.env.GITHUB_RUN_ID ?? null,
  workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT ?? null, sourceHashes: {}, dependencyHashes: {},
  nativeAdmission: false, scientificAdmission: false };

function writeReport() {
  mkdirSync(path.dirname(reportPath), { recursive: true });
  const text = JSON.stringify(report, null, 2) + '\n';
  if (Buffer.byteLength(text) > maxReportBytes) {
    report = { schema: 1, kind: 'hosted-n-chalcogen-library-formation-development', state: 'report-bound-failure',
      sourceRepository: process.env.GITHUB_REPOSITORY ?? null, sourceCommit: process.env.GITHUB_SHA ?? null,
      sourceRef: process.env.GITHUB_REF ?? null, workflowRunId: process.env.GITHUB_RUN_ID ?? null,
      workflowRunAttempt: process.env.GITHUB_RUN_ATTEMPT ?? null, failureCode: 'REPORT_BOUND',
      partialStateBeforeBound: report.state, hostedSource: sourceInfo,
      sourceHashes: report.sourceHashes ?? sourceInfo?.sourceHashes ?? null,
      dependencyHashes: report.dependencyHashes ?? sourceInfo?.dependencyHashes ?? null,
      nativeAdmission: false, scientificAdmission: false };
    const fallback = JSON.stringify(report, null, 2) + '\n';
    if (Buffer.byteLength(fallback) <= maxReportBytes) writeFileSync(reportPath, fallback, { flag: 'w' });
    return;
  }
  writeFileSync(reportPath, text, { flag: 'w' });
}

export function bridgeFailureDiagnostic(action, child, responseCode = null) {
  const stdout = typeof child?.stdout === 'string' ? child.stdout : '';
  const stderr = typeof child?.stderr === 'string' ? child.stderr : '';
  return { action, childStatus: Number.isInteger(child?.status) ? child.status : null,
    childSignal: typeof child?.signal === 'string' && /^[A-Z0-9]+$/.test(child.signal) ? child.signal : null,
    childErrorCode: safeCode(child?.error?.code), responseCode: safeCode(responseCode),
    stdoutBytes: Buffer.byteLength(stdout), stdoutSHA256: safeDigest(stdout),
    stderrBytes: Buffer.byteLength(stderr), stderrSHA256: safeDigest(stderr) };
}

export function safePythonDiagnostic(value) {
  const source = value?.diagnostic;
  if (!source || typeof source !== 'object') return null;
  const result = {};
  if (typeof source.phase === 'string' && /^[a-z-]{1,64}$/.test(source.phase)) result.phase = source.phase;
  if (typeof source.exceptionType === 'string' && /^[A-Za-z0-9_]{1,64}$/.test(source.exceptionType)) result.exceptionType = source.exceptionType;
  if (Number.isInteger(source.errno)) result.errno = source.errno;
  if (source.trace && typeof source.trace === 'object' &&
      ['formation-bridge.py', 'n-chalcogen-formation-first-fit.py', 'pipeline.py', 'normalization.py'].includes(source.trace.file) &&
      typeof source.trace.function === 'string' && /^[A-Za-z0-9_]{1,64}$/.test(source.trace.function) && Number.isInteger(source.trace.line)) {
    result.trace = { file: source.trace.file, function: source.trace.function, line: source.trace.line };
  }
  const observed = source.observedPython;
  if (observed && typeof observed === 'object' &&
      ['version', 'implementation', 'cacheTag'].every(key => typeof observed[key] === 'string') &&
      ['imageOS', 'imageVersion'].every(key => typeof observed[key] === 'string' || observed[key] === null) &&
      typeof observed.binarySHA256 === 'string' && /^[0-9a-f]{64}$/.test(observed.binarySHA256)) {
    result.observedPython = { version: observed.version, implementation: observed.implementation, cacheTag: observed.cacheTag,
      binarySHA256: observed.binarySHA256, imageOS: observed.imageOS, imageVersion: observed.imageVersion };
  }
  return Object.keys(result).length ? result : null;
}

function safeHashMap(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const entries = Object.entries(value);
  if (entries.length > 128 || entries.some(([key, digest]) => !/^[A-Za-z0-9._/-]{1,256}$/.test(key) ||
      typeof digest !== 'string' || !/^[0-9a-f]{64}$/.test(digest))) return null;
  return Object.fromEntries(entries);
}

function bridge(action, token = null, request = null) {
  const args = ['-I', '-B', bridgePath, action];
  if (token !== null) args.push(token);
  const child = spawnSync('/usr/bin/python3', args, {
    cwd: process.cwd(), input: request === null ? '' : JSON.stringify(request), encoding: 'utf8',
    timeout: action === 'prepare' ? 10 * 60 * 1000 : 3 * 60 * 1000,
    maxBuffer: 2 * 1024 * 1024, windowsHide: true
  });
  const persistFailure = (responseCode, value = null) => {
    const diagnostic = bridgeFailureDiagnostic(action, child, responseCode);
    const pythonDiagnostic = safePythonDiagnostic(value);
    report.bridgeDiagnostic = pythonDiagnostic ? { ...diagnostic, python: pythonDiagnostic } : diagnostic;
    const sourceHashes = safeHashMap(value?.sourceHashes);
    const dependencyHashes = safeHashMap(value?.dependencyHashes);
    if (sourceHashes) report.sourceHashes = sourceHashes;
    if (dependencyHashes) report.dependencyHashes = dependencyHashes;
    writeReport();
  };
  if (child.error || child.status !== 0 || typeof child.stdout !== 'string') {
    persistFailure('BRIDGE_PROCESS_FAILED');
    const error = new Error('BRIDGE_PROCESS_FAILED'); error.code = 'BRIDGE_PROCESS_FAILED'; throw error;
  }
  let value;
  try { value = JSON.parse(child.stdout); } catch {
    persistFailure('BRIDGE_RESPONSE_INVALID');
    const error = new Error('BRIDGE_RESPONSE_INVALID'); error.code = 'BRIDGE_RESPONSE_INVALID'; throw error;
  }
  if (!value || value.ok !== true) {
    const code = /^[A-Z0-9_]{1,64}$/.test(value?.code ?? '') ? value.code : 'BRIDGE_REJECTED';
    persistFailure(code, value);
    const error = new Error(code); error.code = code; throw error;
  }
  return value;
}

async function main() {
  if (process.argv.length !== 2) throw Object.assign(new Error('NO_COMMAND_LINE_OVERRIDES'), { code: 'NO_COMMAND_LINE_OVERRIDES' });
  writeReport();
  let token = null, trainingSupport = null, outputBounds = null;
  report.state = 'adopted-lock-callback'; writeReport();
  const result = await runHostedLibraryFormation({
    prepare: async () => {
      report.state = 'exact-source-acquisition-and-frozen-population'; writeReport();
      const prepared = bridge('prepare');
      token = prepared.token;
      sourceInfo = prepared.hostedSource;
      report.sourceHashes = prepared.sourceHashes;
      report.dependencyHashes = prepared.dependencyHashes;
      outputBounds = prepared.outputBounds;
      let selectedFitSHA256 = null;
      const stages = {
        get selected_fit_hash() { return selectedFitSHA256; },
        set selected_fit_hash(value) {
          if (typeof value !== 'string' || !/^[0-9a-f]{64}$/.test(value)) {
            const error = new Error('SELECTION_NOT_FROZEN'); error.code = 'SELECTION_NOT_FROZEN'; throw error;
          }
          selectedFitSHA256 = value;
        },
        stage(role) {
          report.state = `source-target-stage-${role}`; writeReport();
          return bridge('stage', token, { role, selectedFitSHA256 }).rows;
        }
      };
      return { stages, minimumAvailability: prepared.minimumAvailability, hostedSource: prepared.hostedSource,
        cleanup: () => bridge('cleanup', token) };
    },
    evaluate: async input => {
      report.state = `audited-${input.phase}-metrics`; writeReport();
      const predictions = input.rows.map(row => {
        try { return input.predict(row.vector); } catch { return null; }
      });
      const observed = bridge('evaluate', token, {
        phase: input.phase, rows: input.rows, trainingRows: input.trainingRows,
        predictions, trainingAvailability: input.trainingAvailability,
        ...(input.calibration ? { calibration: input.calibration } : {}),
        ...(input.calibrationMetrics ? { calibrationMetrics: input.calibrationMetrics } : {})
      });
      if (!trainingSupport) trainingSupport = observed.trainingSupport;
      if (observed.outputBounds) outputBounds = observed.outputBounds;
      return observed;
    }
  });
  const { model, ...summary } = result;
  report.result = summary;
  report.hostedSource = result.hostedSource ?? null;
  report.sourceHashes = result.hostedSource?.sourceHashes ?? report.sourceHashes;
  report.dependencyHashes = result.hostedSource?.dependencyHashes ?? report.dependencyHashes;
  report.modelProposal = model ? { schema: 1, kind: 'data-only-n-chalcogen-formation-library-model',
    model, input: { features: result.hostedSource?.features ?? null, trainingSupport },
    output: { unit: 'eV/atom', signed: true, validZero: true, bounds: outputBounds, clip: false,
      outsideSupport: 'abstain', outsideBounds: 'abstain' },
    fitSHA256: result.selectedFitSHA256, refit: false, nativeAdmission: false, scientificAdmission: false,
    persistence: { state: 'unverified', nextCheck: 'bounded selected-fit library load/serialization roundtrip for both MLR and RF; no browser parity observed' },
    qualification: 'not-established' } : null;
  report.state = result.state;
  report.nativeAdmission = false;
  report.scientificAdmission = false;
  writeReport();
}

function handleFailure(error) {
  const failedAt = report.state;
  report.state = 'failed';
  report.failureCode = safeCode(error?.code) ?? report.bridgeDiagnostic?.responseCode ?? 'RUNNER_FAILED';
  report.failureStage = failedAt;
  report.lastProgressState = failedAt;
  report.hostedSource = sourceInfo;
  report.sourceHashes = sourceInfo?.sourceHashes ?? report.sourceHashes;
  report.dependencyHashes = sourceInfo?.dependencyHashes ?? report.dependencyHashes;
  report.nativeAdmission = false;
  report.scientificAdmission = false;
  writeReport();
  process.exitCode = 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main().catch(handleFailure);
