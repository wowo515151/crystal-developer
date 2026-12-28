import { createHash } from 'node:crypto';
import { nearestRankP95 } from './summarize-mmff94-warm-samples.mjs';
import { qualifyMMFF94MemoryPhases } from './qualify-mmff94-memory-phases.mjs';

const orders = Object.freeze([[1, 2, 4], [4, 1, 2], [2, 4, 1]]);
const positions = Object.freeze(orders.flatMap((order, repeat) =>
  order.map((slots, position) => Object.freeze({ repeat: repeat + 1, position: position + 1, slots, order }))));
const memorySlots = Object.freeze([1, 2, 4]);
const metricNames = Object.freeze([
  'coldPoolStartBatchMs', 'warmBatchMs', 'pairedBatchDeltaMs',
  'coldPerTaskRoundTripMs', 'warmPerTaskRoundTripMs', 'pairedPerTaskDeltaMs',
  'coldNearestRankP95Ms', 'warmNearestRankP95Ms', 'pairedP95DeltaMs',
  'isolatedStartupMs', 'queueWaitMs', 'transferDurationMs'
]);
const own = (value, key) => Object.hasOwn(value, key);
const finitePositive = value => typeof value === 'number' && Number.isFinite(value) && value > 0;
const finiteNonnegative = value => typeof value === 'number' && Number.isFinite(value) && value >= 0;
function canonical(value) {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === 'object') return Object.fromEntries(Object.keys(value).sort()
    .map(key => [key, canonical(value[key])]));
  return value;
}
const sha = value => createHash('sha256').update(JSON.stringify(canonical(value))).digest('hex');

function invalid(message, code = 'INVALID_SESSION_METROLOGY_INPUT') {
  throw Object.assign(new Error(message), { code });
}

function inputScope(session) {
  const report = session?.report;
  if (!report || typeof report !== 'object' || Array.isArray(report)) invalid('A session report is required.');
  const { studyId, deviceId } = session;
  const { runId, sourceCommit, buildSHA256, browser, cohort, jobs, baselineReplySHA256,
    baselineReplyOrder, threadsReported, isolated, sharedArrayBuffer, processMemorySamplingEnabled,
    toleranceKcalMol } = report;
  if (![studyId, deviceId, cohort].every(value => typeof value === 'string' &&
      /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value)) ||
      typeof runId !== 'string' || !/^[1-9][0-9]{0,19}$/.test(runId) ||
      !/^[a-f0-9]{40}$/.test(sourceCommit || '') ||
      ![buildSHA256, baselineReplySHA256].every(value => /^[a-f0-9]{64}$/.test(value || '')) ||
      typeof browser !== 'string' || !browser.trim() || browser.length > 160 ||
      !Number.isSafeInteger(threadsReported) || threadsReported < 1 ||
      ![isolated, sharedArrayBuffer, processMemorySamplingEnabled].every(value => typeof value === 'boolean') ||
      toleranceKcalMol !== 1e-4 || !Array.isArray(jobs) || jobs.length !== 8 ||
      jobs.some(value => typeof value !== 'string' || !value.trim() || value.length > 4000) ||
      !Array.isArray(baselineReplyOrder) || baselineReplyOrder.length !== 8 ||
      baselineReplyOrder.some((value, index) => value !== index)) invalid('Session scope or baseline is incomplete.');
  return Object.freeze({ studyId, deviceId, runId, sourceCommit, buildSHA256, browser, cohort,
    jobs: Object.freeze([...jobs]), baselineReplySHA256, baselineReplyOrder: Object.freeze([...baselineReplyOrder]),
    threadsReported, isolated, sharedArrayBuffer, processMemorySamplingEnabled, toleranceKcalMol });
}

function scopeSignature(scope) {
  const { runId, ...shared } = scope;
  return JSON.stringify(shared);
}

function measurementSignature(session) {
  const report = session.report;
  return sha({ studyId: session.studyId, deviceId: session.deviceId,
    sourceCommit: report.sourceCommit, buildSHA256: report.buildSHA256, browser: report.browser,
    cohort: report.cohort, jobs: report.jobs, baselineReplySHA256: report.baselineReplySHA256,
    baselineReplyOrder: report.baselineReplyOrder, threadsReported: report.threadsReported,
    isolated: report.isolated, sharedArrayBuffer: report.sharedArrayBuffer,
    processMemorySamplingEnabled: report.processMemorySamplingEnabled, toleranceKcalMol: report.toleranceKcalMol,
    repeatedWarmRounds: report.repeatedWarmRounds, batches: report.batches, cancellation: report.cancellation,
    measurementPhases: report.measurementPhases,
    memorySchedule: report.memorySchedule, memoryBudget: report.memoryBudget,
    beforeWorkers: report.beforeWorkers, afterTermination: report.afterTermination });
}

function memoryRows(report, runId) {
  const expected = [
    { kind: 'cancellation', repeat: 0, position: 1, slots: 2, wave: 1, label: 'pool-start-slots-2-wave-1' }
  ];
  for (const slots of memorySlots) for (const [policy, wave, labelPolicy] of [
    ['freshWorker', 1, 'fresh-worker'], ['poolStart', 1, 'pool-start'], ['warmCompute', 2, 'warm-compute']
  ]) expected.push({ kind: 'workload', repeat: 0, position: 0, slots, wave,
    label: `${labelPolicy}-slots-${slots}-wave-${wave}`, policy });
  for (const [repeat, order] of orders.entries()) for (const [position, slots] of order.entries()) {
    expected.push({ kind: 'workload', repeat: repeat + 1, position: position + 1, slots, wave: 1,
      label: `pool-start-slots-${slots}-wave-1`, policy: 'poolStart' });
    expected.push({ kind: 'workload', repeat: repeat + 1, position: position + 1, slots, wave: 2,
      label: `warm-compute-slots-${slots}-wave-2`, policy: 'warmCompute' });
  }
  let qualified = null;
  try { qualified = qualifyMMFF94MemoryPhases(report, runId); } catch { /* Missing schedule stays explicit below. */ }
  const qualifiedRows = qualified?.rows ?? [];
  return expected.map(item => {
    const match = qualifiedRows.filter(row => row.kind === item.kind && row.repeat === item.repeat &&
      (item.repeat === 0 || row.position == null || row.position === item.position) &&
      row.slots === item.slots && row.wave === item.wave &&
      row.label === item.label);
    const row = match.length === 1 ? match[0] : null;
    let sourceRows = [];
    if (item.kind === 'cancellation') {
      if (report.cancellation && typeof report.cancellation === 'object') sourceRows = [report.cancellation.memory];
    } else if (item.repeat === 0) {
      const batchPolicy = item.policy === 'freshWorker' ? 'fresh' : item.policy === 'poolStart' ? 'pool-start' : 'reused';
      sourceRows = (Array.isArray(report.batches) ? report.batches : [])
        .filter(batch => batch?.slots === item.slots && batch?.policy === batchPolicy).map(batch => batch.memory);
    } else {
      sourceRows = (Array.isArray(report.repeatedWarmRounds) ? report.repeatedWarmRounds : [])
        .filter(round => round?.repeat === item.repeat && round?.position === item.position)
        .map(round => item.wave === 1 ? round.poolStartMemory : round.memory);
    }
    const observedCount = sourceRows.filter(value => value !== undefined && value !== null).length;
    const scheduleCount = item.kind === 'cancellation' ? (report.cancellation ? 1 : 0) : item.repeat === 0 ?
      (Array.isArray(report.batches) ? report.batches.filter(batch => batch?.slots === item.slots &&
        batch?.policy === (item.policy === 'freshWorker' ? 'fresh' : item.policy === 'poolStart' ? 'pool-start' : 'reused')).length : 0) :
      (Array.isArray(report.repeatedWarmRounds) ? report.repeatedWarmRounds.filter(round =>
        round?.repeat === item.repeat && round?.position === item.position).length : 0);
    const repeatedColdRows = item.kind === 'workload' && item.repeat > 0 && item.wave === 1 ?
      (Array.isArray(report.repeatedWarmRounds) ? report.repeatedWarmRounds.filter(round =>
        round?.repeat === item.repeat && round?.position === item.position) : []) : [];
    const contradictoryMirror = repeatedColdRows.some(round => round.poolStart?.memory != null &&
      round.poolStartMemory != null && JSON.stringify(canonical(round.poolStart.memory)) !==
        JSON.stringify(canonical(round.poolStartMemory)));
    const status = contradictoryMirror ? 'contradictory-memory-copy' :
      scheduleCount > 1 || match.length > 1 ? 'duplicate' : match.length === 0 ? 'missing' :
      row.labelMatches === false ? 'wrong-label' : row.status;
    return Object.freeze({ runId, ...item, expectedCount: 1, observedCount, scheduleCount,
      status, labelMatches: row?.labelMatches ?? null, accountingComplete: qualified?.accountingComplete ?? false });
  });
}

function phaseStatus(row, position, phase, memory) {
  const key = `${position.repeat}/${position.position}/${position.slots}/${phase === 'cold' ? 1 : 2}`;
  const match = memory.filter(item => item.kind === 'workload' && item.repeat === position.repeat &&
    item.position === position.position && item.slots === position.slots && item.wave === (phase === 'cold' ? 1 : 2));
  if (match.length !== 1) return Object.freeze({ key, status: match.length ? 'duplicate' : 'missing' });
  return Object.freeze({ key, status: match[0].status, labelMatches: match[0].labelMatches });
}

function resultCell(session, scope, position, memory) {
  const rounds = Array.isArray(session.report.repeatedWarmRounds) ? session.report.repeatedWarmRounds : [];
  const matches = rounds.filter(row => row && row.repeat === position.repeat && row.position === position.position);
  const base = { runId: scope.runId, ...position, expectedCount: 1, observedCount: matches.length };
  if (matches.length !== 1) return Object.freeze({ ...base,
    status: matches.length > 1 ? 'duplicate' : 'missing',
    memory: Object.freeze({ cold: phaseStatus(null, position, 'cold', memory), warm: phaseStatus(null, position, 'warm', memory) }) });
  const row = matches[0];
  const pair = row.poolStart;
  const scheduleOK = row.slots === position.slots && Array.isArray(row.order) &&
    row.order.length === position.order.length && row.order.every((slots, index) => slots === position.order[index]);
  const coldReplies = pair?.poolStartReplyMs;
  const warmReplies = pair?.warmReplyMs;
  const warmAlias = row.replyMs;
  const repliesOK = [coldReplies, warmReplies, warmAlias].every(values => Array.isArray(values) &&
    values.length === scope.jobs.length && values.every(finiteNonnegative));
  const pairIdentityOK = pair?.orderIdentity === JSON.stringify(scope.jobs) && repliesOK &&
    warmReplies?.every((value, index) => value === warmAlias[index]);
  const coldParityOK = pair?.completed === scope.jobs.length && pair?.sameXYZ === scope.jobs.length &&
    finiteNonnegative(pair?.maxEnergyDifference) && pair.maxEnergyDifference <= scope.toleranceKcalMol &&
    pair.energyTolerance === scope.toleranceKcalMol;
  const warmParityOK = row.completed === scope.jobs.length && row.sameXYZ === scope.jobs.length &&
    row.withinTolerance === true && finiteNonnegative(row.maxDifference) && row.maxDifference <= scope.toleranceKcalMol;
  const workerCountOK = row.created === position.slots && row.peak === position.slots;
  const timingOK = finitePositive(pair?.elapsedMs) && finitePositive(row.elapsedMs);
  const status = !scheduleOK ? 'schedule-mismatch' : !workerCountOK ? 'worker-count-mismatch' :
    !pairIdentityOK ? 'reply-identity-or-vector-mismatch' : !coldParityOK || !warmParityOK ? 'parity-failed' :
    !timingOK ? 'timing-missing-or-invalid' : 'supported';
  const memoryPhases = Object.freeze({ cold: phaseStatus(row, position, 'cold', memory),
    warm: phaseStatus(row, position, 'warm', memory) });
  if (status !== 'supported') return Object.freeze({ ...base, status, memory: memoryPhases });
  const coldP95Ms = nearestRankP95(coldReplies), warmP95Ms = nearestRankP95(warmReplies);
  return Object.freeze({ ...base, status, coldPoolStartBatchMs: pair.elapsedMs, warmBatchMs: row.elapsedMs,
    pairedBatchDeltaMs: row.elapsedMs - pair.elapsedMs,
    coldPerTaskRoundTripMs: Object.freeze([...coldReplies]), warmPerTaskRoundTripMs: Object.freeze([...warmReplies]),
    pairedPerTaskDeltaMs: Object.freeze(warmReplies.map((value, index) => value - coldReplies[index])),
    coldNearestRankP95Ms: coldP95Ms, warmNearestRankP95Ms: warmP95Ms,
    pairedP95DeltaMs: warmP95Ms - coldP95Ms, p95SampleCountPerPhase: scope.jobs.length,
    p95Definition: 'Nearest rank ceil(0.95 × 8); this is the maximum of eight task samples.', memory: memoryPhases });
}

function supportRecord(cell, metric, observedCount, status) {
  return Object.freeze({ runId: cell.runId, repeat: cell.repeat, position: cell.position,
    slots: cell.slots, metric, expectedCount: 1, observedCount, status });
}

function median(values) {
  const ordered = [...values].sort((a, b) => a - b);
  const middle = Math.floor(ordered.length / 2);
  return ordered.length % 2 ? ordered[middle] : (ordered[middle - 1] + ordered[middle]) / 2;
}

function describe(values) {
  return Object.freeze({ sessionCount: values.length, median: median(values), minimum: Math.min(...values), maximum: Math.max(...values) });
}

function pairedSummary(cells, key) {
  const supported = cells.filter(cell => cell.status === 'supported' && Number.isFinite(cell[key]));
  if (supported.length !== cells.length || supported.length < 3) return Object.freeze({
    status: 'withheld', expectedSessions: cells.length, supportedSessions: supported.length, summary: null });
  return Object.freeze({ status: 'complete', expectedSessions: cells.length, supportedSessions: supported.length,
    summary: describe(supported.map(cell => cell[key])) });
}

function summarizeMeasurementPhases(report, runId) {
  const phases = report.measurementPhases;
  if (phases == null) return Object.freeze({ runId, status: 'not-present', expectedRequests: 216,
    observedRequests: 0, duplicateKeys: 0, phaseMetrics: null, cancellationSettlementMs: null,
    wholeSessionElapsedMs: null, workerExitObserved: false });
  if (!phases || phases.schema !== 'mmff94-main-clock-phases@1' ||
      phases.clockDomain !== 'page-performance.now' || phases.sessionId !== runId ||
      phases.sessionOrdinal !== 1 || !Array.isArray(phases.requests) || phases.requests.length > 216 ||
      !finiteNonnegative(phases.startedAtMs) || !finiteNonnegative(phases.endedAtMs) ||
      !finiteNonnegative(phases.elapsedMs) || phases.endedAtMs < phases.startedAtMs ||
      Math.abs(phases.elapsedMs - (phases.endedAtMs - phases.startedAtMs)) > 0.02)
    return Object.freeze({ runId, status: 'invalid', expectedRequests: 216,
      observedRequests: Array.isArray(phases?.requests) ? phases.requests.length : 0, duplicateKeys: 0,
      phaseMetrics: null, cancellationSettlementMs: null, wholeSessionElapsedMs: null, workerExitObserved: false });
  const expectedKey = row => [row.repeat, row.position, row.wave, row.slots, row.slot, row.jobOrdinal, row.policy].join('/');
  const keys = new Set(), rows = phases.requests;
  const expectedKeys = new Set();
  for (const slots of memorySlots) for (const [wave, policy] of [[1, 'fresh-worker'], [1, 'pool-start'], [2, 'warm-compute']])
    for (let jobOrdinal = 0; jobOrdinal < 8; jobOrdinal++) expectedKeys.add([0, 0, wave, slots,
      jobOrdinal % slots + 1, jobOrdinal, policy].join('/'));
  for (const position of positions) for (const [wave, policy] of [[1, 'pool-start'], [2, 'warm-compute']])
    for (let jobOrdinal = 0; jobOrdinal < 8; jobOrdinal++) expectedKeys.add([position.repeat, position.position,
      wave, position.slots, jobOrdinal % position.slots + 1, jobOrdinal, policy].join('/'));
  let valid = rows.length === 216;
  for (const row of rows) {
    const supportedPlan = Number.isSafeInteger(row?.repeat) && Number.isSafeInteger(row?.position) &&
      Number.isSafeInteger(row?.wave) && [1, 2, 4].includes(row?.slots) &&
      Number.isSafeInteger(row?.slot) && row.slot >= 1 && row.slot <= row.slots &&
      Number.isSafeInteger(row?.jobOrdinal) && row.jobOrdinal >= 0 && row.jobOrdinal < 8 &&
      ((row.repeat === 0 && row.position === 0 && row.wave === 1 &&
        ['fresh-worker', 'pool-start'].includes(row.policy) ||
        row.repeat === 0 && row.position === 0 && row.wave === 2 && row.policy === 'warm-compute') ||
       (row.repeat >= 1 && row.repeat <= 3 && row.position >= 1 && row.position <= 3 &&
        (row.wave === 1 && row.policy === 'pool-start' || row.wave === 2 && row.policy === 'warm-compute')));
    const times = [row?.submittedAtMs, row?.postStartedAtMs, row?.postReturnedAtMs,
      row?.receivedAckAtMs, row?.readyAckAtMs, row?.resultAckAtMs];
    const contextValid = finiteNonnegative(row?.enqueuedAtMs) && finiteNonnegative(row?.dequeuedAtMs) &&
      finiteNonnegative(row?.workerCreatedAtMs) && row.enqueuedAtMs <= row.dequeuedAtMs &&
      row.dequeuedAtMs <= row.submittedAtMs && row.workerCreatedAtMs <= row.postStartedAtMs;
    const close = (actual, expected) => Number.isFinite(actual) && Math.abs(actual - expected) <= 0.02;
    if (row?.sessionId !== runId || row.sessionOrdinal !== 1 || !supportedPlan ||
        !contextValid || times.some(value => !finiteNonnegative(value)) || times.some((value, index) => index && value < times[index - 1]) ||
        !finiteNonnegative(row.postMessageCallMs) || !finiteNonnegative(row.postToReceivedAckMs) ||
        !finiteNonnegative(row.receivedToReadyAckMs) || !finiteNonnegative(row.readyToAckMs) ||
        !finiteNonnegative(row.resultRoundTripMs) || !finiteNonnegative(row.queueWaitMs) || row.status !== 'completed' ||
        !close(row.queueWaitMs, row.dequeuedAtMs - row.enqueuedAtMs) ||
        !close(row.postMessageCallMs, row.postReturnedAtMs - row.postStartedAtMs) ||
        !close(row.postToReceivedAckMs, row.receivedAckAtMs - row.postStartedAtMs) ||
        !close(row.receivedToReadyAckMs, row.readyAckAtMs - row.receivedAckAtMs) ||
        !close(row.readyToAckMs, row.resultAckAtMs - row.readyAckAtMs) ||
        !close(row.resultRoundTripMs, row.resultAckAtMs - row.submittedAtMs)) valid = false;
    keys.add(expectedKey(row));
  }
  const duplicateKeys = rows.length - keys.size;
  if (duplicateKeys || keys.size !== expectedKeys.size || [...expectedKeys].some(key => !keys.has(key))) valid = false;
  const values = field => rows.map(row => row[field]).filter(finiteNonnegative);
  const summarize = field => { const observed = values(field); return observed.length ? describe(observed) : null; };
  const phaseMetrics = Object.freeze({ batchEnqueueToLaneDequeueMs: summarize('queueWaitMs'),
    postMessageCallMs: summarize('postMessageCallMs'),
    postToReceivedAckMs: summarize('postToReceivedAckMs'),
    receivedToReadyAckMs: summarize('receivedToReadyAckMs'),
    readyToResultAckMs: summarize('readyToAckMs'),
    submissionToResultAckMs: summarize('resultRoundTripMs'),
    transferDurationMs: Object.freeze({ status: 'not-observed', value: null }) });
  const cancellation = phases.cancellation;
  const cancellationSettlementMs = cancellation && finiteNonnegative(cancellation.settlementMs) &&
    finiteNonnegative(cancellation.cancelRequestedAtMs) && finiteNonnegative(cancellation.settledAtMs) &&
    Math.abs(cancellation.settlementMs - (cancellation.settledAtMs - cancellation.cancelRequestedAtMs)) <= 0.02 &&
    cancellation.workerExitObserved === false ? cancellation.settlementMs : null;
  return Object.freeze({ runId, status: valid ? 'supported' : 'invalid', expectedRequests: 216,
    observedRequests: rows.length, duplicateKeys, phaseMetrics, cancellationSettlementMs,
    cancellationStatus: cancellationSettlementMs == null ? 'missing-or-invalid' : 'promise-settlement-observed-worker-exit-unknown',
    wholeSessionElapsedMs: phases.elapsedMs, workerExitObserved: false });
}

/** Predeclared paired metrology over supplied records only; this never authenticates hosted execution. */
export function compareMMFF94SessionMetrology(sessions) {
  if (!Array.isArray(sessions) || sessions.length < 3 || sessions.length > 32)
    invalid('Supply at least three and at most 32 distinct sessions.');
  const scopes = sessions.map(inputScope);
  for (const session of sessions) {
    let encoded;
    try { encoded = JSON.stringify(session.report); } catch { invalid('Session report is not bounded JSON data.'); }
    if (typeof encoded !== 'string' || new TextEncoder().encode(encoded).byteLength > 1048576)
      invalid('Session report exceeds the one-megabyte retained-record limit.');
    if (Array.isArray(session.report.repeatedWarmRounds) && session.report.repeatedWarmRounds.length > 27)
      invalid('Repeated-row input exceeds the bounded duplicate-review limit.');
    if (Array.isArray(session.report.batches) && session.report.batches.length > 27)
      invalid('Initial-batch input exceeds the bounded duplicate-review limit.');
  }
  if (new Set(scopes.map(scope => scope.runId)).size !== scopes.length) invalid('Repeated run IDs are not distinct sessions.', 'REPEATED_SESSION_INPUT');
  if (new Set(sessions.map(measurementSignature)).size !== sessions.length)
    invalid('Repeated measurement input cannot be relabeled as another run.', 'REPEATED_SESSION_INPUT');
  if (scopes.some(scope => scopeSignature(scope) !== scopeSignature(scopes[0])))
    invalid('Sessions do not share the exact predeclared workload and build.');
  const cellsBySession = [], memoryBySession = [], extras = [];
  for (let index = 0; index < sessions.length; index++) {
    const session = sessions[index], scope = scopes[index];
    const memory = memoryRows(session.report, scope.runId);
    memoryBySession.push(memory);
    const rounds = Array.isArray(session.report.repeatedWarmRounds) ? session.report.repeatedWarmRounds : [];
    const expected = new Set(positions.map(position => `${position.repeat}/${position.position}`));
    const outOfPlan = rounds.filter(row => !row || !expected.has(`${row.repeat}/${row.position}`));
    extras.push(Object.freeze({ runId: scope.runId, outOfPlanCount: outOfPlan.length }));
    cellsBySession.push(positions.map(position => resultCell(session, scope, position, memory)));
  }
  const supportMatrix = [];
  for (const cells of cellsBySession) for (const cell of cells) {
    const pairStatus = cell.status === 'supported' ? 'supported' : cell.status;
    for (const metric of metricNames) {
      const measured = ['coldPoolStartBatchMs', 'warmBatchMs', 'pairedBatchDeltaMs',
        'coldPerTaskRoundTripMs', 'warmPerTaskRoundTripMs', 'pairedPerTaskDeltaMs',
        'coldNearestRankP95Ms', 'warmNearestRankP95Ms', 'pairedP95DeltaMs'].includes(metric);
      supportMatrix.push(supportRecord(cell, metric, measured ? cell.observedCount : 0,
        measured ? pairStatus : metric === 'isolatedStartupMs' ? 'not-isolated-in-retained-schema' : 'not-retained'));
    }
  }
  const memoryMatrix = memoryBySession.flat();
  const cancellationMatrix = sessions.map((session, index) => {
    const cancellation = session.report.cancellation;
    const expected = 1;
    const present = cancellation && typeof cancellation === 'object' && !Array.isArray(cancellation);
    const outcomeConsistent = present && cancellation.terminated === 2 && cancellation.pendingSkipped === 6 &&
      cancellation.repliesAccepted === 0;
    const memory = memoryBySession[index].filter(row => row.kind === 'cancellation');
    return Object.freeze({ runId: scopes[index].runId, repeat: 0, position: 1, slots: 2, wave: 1,
      expectedCount: expected, observedCount: present ? 1 : 0,
      outcomeStatus: !present ? 'missing' : outcomeConsistent ? 'counts-consistent-duration-unavailable' : 'inconsistent',
      settlementMsStatus: 'not-retained', settlementMs: null,
      memoryStatus: memory.length === 1 ? memory[0].status : memory.length ? 'duplicate' : 'missing' });
  });
  const measurementPhaseSessions = sessions.map((session, index) =>
    summarizeMeasurementPhases(session.report, scopes[index].runId));
  const summaries = positions.map(position => {
    const cells = cellsBySession.map(rows => rows.find(cell => cell.repeat === position.repeat && cell.position === position.position));
    return Object.freeze({ repeat: position.repeat, position: position.position, slots: position.slots,
      coldPoolStartBatchMs: pairedSummary(cells, 'coldPoolStartBatchMs'), warmBatchMs: pairedSummary(cells, 'warmBatchMs'),
      pairedBatchDeltaMs: pairedSummary(cells, 'pairedBatchDeltaMs'),
      coldNearestRankP95Ms: pairedSummary(cells, 'coldNearestRankP95Ms'),
      warmNearestRankP95Ms: pairedSummary(cells, 'warmNearestRankP95Ms'),
      pairedP95DeltaMs: pairedSummary(cells, 'pairedP95DeltaMs'),
      perTaskDeltaByJob: Object.freeze(scopes[0].jobs.map((_, jobIndex) => {
        const values = cells.filter(cell => cell.status === 'supported').map(cell => cell.pairedPerTaskDeltaMs[jobIndex]);
        return Object.freeze({ jobIndex, expectedSessions: cells.length, supportedSessions: values.length,
          status: values.length === cells.length && values.length >= 3 ? 'complete' : 'withheld',
          summary: values.length === cells.length && values.length >= 3 ? describe(values) : null });
      })) });
  });
  const matrixKeys = supportMatrix.map(row => [row.runId, row.repeat, row.position, row.slots, row.metric].join('/'));
  const memoryKeys = memoryMatrix.map(row => [row.runId, row.kind, row.repeat, row.position, row.slots, row.wave, row.label].join('/'));
  const cancellationKeys = cancellationMatrix.map(row => row.runId + '/cancel/' + row.repeat + '/' + row.position + '/' + row.slots + '/' + row.wave);
  const duplicateMatrixKeys = keyCountDuplicates(matrixKeys) + keyCountDuplicates(memoryKeys) + keyCountDuplicates(cancellationKeys);
  const matrixExpected = sessions.length * positions.length * metricNames.length;
  const memoryExpected = sessions.length * 28;
  const identityExactlyOnce = matrixKeys.length === matrixExpected && memoryKeys.length === memoryExpected &&
    cancellationKeys.length === sessions.length && duplicateMatrixKeys === 0;
  const duplicateObservationCells = supportMatrix.filter(row => row.observedCount > 1).length +
    memoryMatrix.filter(row => row.observedCount > 1).length + cancellationMatrix.filter(row => row.observedCount > 1).length;
  const missingObservationCells = supportMatrix.filter(row => row.status === 'missing').length +
    memoryMatrix.filter(row => row.status === 'missing').length + cancellationMatrix.filter(row => row.outcomeStatus === 'missing').length;
  const statusComplete = cellsBySession.flat().every(cell => cell.status === 'supported') &&
    extras.every(row => row.outOfPlanCount === 0) && duplicateMatrixKeys === 0 && duplicateObservationCells === 0;
  return Object.freeze({ schema: 'mmff94-balanced-session-metrology@1',
    status: statusComplete ? 'paired-timing-complete' : 'paired-timing-withheld',
    predeclared: Object.freeze({ minimumDistinctRunIds: 3, exactScopeRequired: true, matrix: 'three counterbalanced repeats; slots 1,2,4; positions paired exactly; job order bound',
      primaryBatchContrast: 'warmBatchMs - coldPoolStartBatchMs', p95: 'nearest rank ceil(0.95 × 8), per phase and per session-position',
      memory: 'one exact status per declared memory phase; missing/incomplete/observer-off never imputed',
      unsupportedComponents: Object.freeze(['isolated worker startup duration', 'queue wait duration', 'transfer duration',
        'cancellation-to-settlement duration', 'whole-session total duration']) }),
    scope: Object.freeze({ studyId: scopes[0].studyId, deviceId: scopes[0].deviceId, sourceCommit: scopes[0].sourceCommit,
      buildSHA256: scopes[0].buildSHA256, browser: scopes[0].browser, cohort: scopes[0].cohort,
      orderedJobsSHA256: sha(scopes[0].jobs), baselineReplySHA256: scopes[0].baselineReplySHA256,
      threadsReported: scopes[0].threadsReported, isolated: scopes[0].isolated, sharedArrayBuffer: scopes[0].sharedArrayBuffer,
      processMemorySamplingEnabled: scopes[0].processMemorySamplingEnabled, toleranceKcalMol: scopes[0].toleranceKcalMol }),
    sessions: Object.freeze(scopes.map((scope, index) => Object.freeze({ runId: scope.runId,
      repeatedInputSHA256: measurementSignature(sessions[index]), cells: Object.freeze(cellsBySession[index]) }))),
    summaries: Object.freeze(summaries), supportMatrix: Object.freeze(supportMatrix), memoryMatrix: Object.freeze(memoryMatrix),
    cancellationMatrix: Object.freeze(cancellationMatrix), measurementPhaseSessions: Object.freeze(measurementPhaseSessions),
    outOfPlan: Object.freeze(extras),
    matrixAudit: Object.freeze({ expectedSupportRows: matrixExpected, actualSupportRows: supportMatrix.length,
      expectedMemoryRows: memoryExpected, actualMemoryRows: memoryMatrix.length,
      expectedCancellationRows: sessions.length, actualCancellationRows: cancellationMatrix.length,
      duplicateKeys: duplicateMatrixKeys, identityExactlyOnce, duplicateObservationCells, missingObservationCells }),
    independentSessionsVerified: false, hostedEvidenceAuthenticated: false,
    workerPromotion: false, slotRecommendation: null, hardwareInference: false, throughputInference: false,
    scientificQualification: false, performanceQualification: false });
}

function keyCountDuplicates(keys) {
  return keys.length - new Set(keys).size;
}
