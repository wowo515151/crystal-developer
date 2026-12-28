import assert from 'node:assert/strict';
import test from 'node:test';
import { compareMMFF94SessionMetrology } from '../scripts/compare-mmff94-session-metrology.mjs';

const orders = [[1, 2, 4], [4, 1, 2], [2, 4, 1]];
const jobs = ['A', 'B', 'C', 'D', 'C', 'D', 'A', 'B'];
const phase = label => ({ label, complete: true, sampleErrors: [], inaccessibleReads: 0,
  accessFailureCodes: {}, vanishedBeforeRead: 0, invalidProcessRecords: 0, processReadErrors: 0,
  invalidRecordCodes: {}, processReadErrorCodes: {}, sampleCount: 4, maxSampledProcessCount: 8,
  distinctObservedProcessLifetimes: 10, maxSampleGapMs: 20, maxSampledAggregateRssKiB: 1000,
  aggregateMethod: 'sum of sampled VmRSS across the session PIDs; parallel reads are not atomic',
  rssIncludesSharedPages: true, simultaneousPeakClaim: false });

function session(runId, offset = 0) {
  const batches = [];
  for (const slots of [1, 2, 4]) for (const [policy, labelPolicy, wave] of [
    ['fresh', 'fresh-worker', 1], ['pool-start', 'pool-start', 1], ['reused', 'warm-compute', 2]
  ]) batches.push({ slots, policy, memory: phase(`${labelPolicy}-slots-${slots}-wave-${wave}`) });
  const repeatedWarmRounds = orders.flatMap((order, r) => order.map((slots, p) => {
    const repeat = r + 1, position = p + 1;
    const coldReply = jobs.map((_, index) => offset + slots * 3 + repeat + index);
    const warmReply = jobs.map((_, index) => offset + slots * 2 + repeat + index);
    const coldMemory = phase(`pool-start-slots-${slots}-wave-1`);
    const warmMemory = phase(`warm-compute-slots-${slots}-wave-2`);
    const poolStart = { elapsedMs: offset + slots * 20 + repeat, orderIdentity: JSON.stringify(jobs),
      poolStartReplyMs: coldReply, warmReplyMs: warmReply, maxEnergyDifference: 0.00001,
      energyTolerance: 0.0001, sameXYZ: jobs.length, completed: jobs.length, memory: coldMemory };
    return { repeat, position, slots, order, created: slots, peak: slots,
      elapsedMs: offset + slots * 10 + repeat, replyMs: [...warmReply], completed: jobs.length,
      maxDifference: 0.00001, sameXYZ: jobs.length, withinTolerance: true,
      poolStartMemory: coldMemory, memory: warmMemory, poolStart };
  }));
  return { studyId: 'retained-variety-v2', deviceId: 'synthetic-host', evidenceKind: 'authored-synthetic-control', report: {
    runId, sourceCommit: 'a'.repeat(40), buildSHA256: 'b'.repeat(64), browser: 'synthetic Chrome',
    cohort: 'retained-variety', baselineReplySHA256: 'c'.repeat(64),
    baselineReplyOrder: [0, 1, 2, 3, 4, 5, 6, 7], threadsReported: 4, isolated: false,
    sharedArrayBuffer: false, processMemorySamplingEnabled: true, toleranceKcalMol: 1e-4,
    jobs: [...jobs],
    repeatedWarmRounds, batches, cancellation: { terminated: 2, pendingSkipped: 6, repliesAccepted: 0,
      memory: phase('pool-start-slots-2-wave-1') },
    beforeWorkers: { hostMemory: { label: 'before-workers' } },
    afterTermination: { hostMemory: { label: 'after-termination' } },
    memorySchedule: { cancellationPhases: 1, initialSlotCounts: [1, 2, 4],
      repeatedOrders: orders, expectedPhases: 28 },
    memoryBudget: { summary: { phases: 28, checkpoints: 8, incompletePhases: 0,
      sampleFailures: {}, setupErrors: [] }, observer: { enabled: true } }
  } };
}

test('pairs cold pool-start and warm task timing at every predeclared position across three sessions', () => {
  const result = compareMMFF94SessionMetrology([session('11', 0), session('12', 5), session('13', 9)]);
  // Diagnostic summary kept to codes and counts; fixtures are authored controls.
  assert.equal(result.status, 'paired-timing-complete');
  assert.equal(result.sessions.length, 3);
  assert.equal(result.sessions.every(row => row.cells.length === 9), true);
  assert.equal(result.sessions.flatMap(row => row.cells).every(row => row.status === 'supported'), true);
  const first = result.sessions[0].cells[0];
  assert.equal(first.coldPoolStartBatchMs, 21);
  assert.equal(first.warmBatchMs, 11);
  assert.equal(first.pairedBatchDeltaMs, -10);
  assert.equal(first.coldNearestRankP95Ms, 11);
  assert.equal(first.warmNearestRankP95Ms, 10);
  assert.equal(first.pairedP95DeltaMs, -1);
  assert.equal(first.p95SampleCountPerPhase, 8);
  assert.deepEqual(first.pairedPerTaskDeltaMs, [-1, -1, -1, -1, -1, -1, -1, -1]);
  assert.equal(result.summaries.length, 9);
  assert.ok(result.summaries.every(row => row.pairedBatchDeltaMs.status === 'complete' &&
    row.pairedP95DeltaMs.status === 'complete' && row.perTaskDeltaByJob.length === 8));
  assert.equal(result.matrixAudit.expectedSupportRows, 3 * 9 * 12);
  assert.equal(result.matrixAudit.actualSupportRows, 3 * 9 * 12);
  assert.equal(result.matrixAudit.expectedMemoryRows, 3 * 28);
  assert.equal(result.matrixAudit.actualMemoryRows, 3 * 28);
  assert.equal(result.matrixAudit.expectedCancellationRows, 3);
  assert.equal(result.matrixAudit.actualCancellationRows, 3);
  assert.equal(result.matrixAudit.identityExactlyOnce, true);
  assert.equal(result.hostedEvidenceAuthenticated, false);
  assert.equal(result.performanceQualification, false);
  assert.equal(result.workerPromotion, false);
});

test('reports startup, queue, transfer and cancellation duration only as absent measures', () => {
  const supplied = session('21');
  supplied.report.cancellation.settlementMs = 0.1;
  const result = compareMMFF94SessionMetrology([supplied, session('22', 3), session('23', 7)]);
  const row = result.supportMatrix.find(item => item.runId === '21' && item.repeat === 1 && item.position === 1 &&
    item.metric === 'isolatedStartupMs');
  assert.equal(row.status, 'not-isolated-in-retained-schema');
  for (const metric of ['queueWaitMs', 'transferDurationMs'])
    assert.equal(result.supportMatrix.find(item => item.runId === '21' && item.repeat === 1 && item.position === 1 &&
      item.metric === metric).status, 'not-retained');
  assert.ok(result.cancellationMatrix.every(item => item.outcomeStatus === 'counts-consistent-duration-unavailable' &&
    item.settlementMsStatus === 'not-retained' && item.settlementMs === null));
  assert.equal(result.predeclared.unsupportedComponents.includes('whole-session total duration'), true);
});

function withMeasurements(item) {
  const requests = [];
  const add = (repeat, position, wave, slots, policy) => {
    for (let jobOrdinal = 0; jobOrdinal < 8; jobOrdinal++) requests.push({
      sessionId: item.report.runId, sessionOrdinal: 1, repeat, position, wave, slots,
      slot: jobOrdinal % slots + 1, jobOrdinal, policy,
      enqueuedAtMs: 1, dequeuedAtMs: 2, workerCreatedAtMs: 2,
      submittedAtMs: 3, postStartedAtMs: 4, postReturnedAtMs: 5,
      receivedAckAtMs: 6, readyAckAtMs: 8, resultAckAtMs: 12,
      queueWaitMs: 1, postMessageCallMs: 1, postToReceivedAckMs: 2, receivedToReadyAckMs: 2,
      readyToAckMs: 4, resultRoundTripMs: 9, status: 'completed' });
  };
  for (const slots of [1, 2, 4]) {
    add(0, 0, 1, slots, 'fresh-worker'); add(0, 0, 1, slots, 'pool-start');
    add(0, 0, 2, slots, 'warm-compute');
  }
  for (const [repeat, order] of orders.entries()) for (const [position, slots] of order.entries()) {
    add(repeat + 1, position + 1, 1, slots, 'pool-start');
    add(repeat + 1, position + 1, 2, slots, 'warm-compute');
  }
  item.report.measurementPhases = { schema: 'mmff94-main-clock-phases@1',
    clockDomain: 'page-performance.now', sessionId: item.report.runId, sessionOrdinal: 1,
    startedAtMs: 0, endedAtMs: 100, elapsedMs: 100, requests,
    cancellation: { cancelRequestedAtMs: 20, settledAtMs: 23, settlementMs: 3, workerExitObserved: false } };
  return item;
}

test('checks optional page-clock phase bindings exactly and keeps transfer and process exit unknown', () => {
  const result = compareMMFF94SessionMetrology([
    withMeasurements(session('211')), withMeasurements(session('212')), withMeasurements(session('213'))
  ]);
  const first = result.measurementPhaseSessions[0];
  assert.equal(first.status, 'supported');
  assert.equal(first.observedRequests, 216);
  assert.equal(first.phaseMetrics.postMessageCallMs.median, 1);
  assert.equal(first.phaseMetrics.batchEnqueueToLaneDequeueMs.median, 1);
  assert.equal(first.phaseMetrics.postToReceivedAckMs.median, 2);
  assert.equal(first.phaseMetrics.receivedToReadyAckMs.median, 2);
  assert.equal(first.phaseMetrics.readyToResultAckMs.median, 4);
  assert.equal(first.phaseMetrics.transferDurationMs.status, 'not-observed');
  assert.equal(first.cancellationSettlementMs, 3);
  assert.equal(first.workerExitObserved, false);
  const broken = withMeasurements(session('221'));
  broken.report.measurementPhases.requests[0].jobOrdinal = 7;
  const invalid = compareMMFF94SessionMetrology([broken, withMeasurements(session('222')),
    withMeasurements(session('223'))]);
  assert.equal(invalid.measurementPhaseSessions[0].status, 'invalid');
});

test('keeps incomplete memory explicit without discarding valid paired timing', () => {
  const b = session('32', 2);
  b.report.repeatedWarmRounds[0].memory = { label: 'warm-compute-slots-1-wave-2', complete: false, sampleErrors: ['GAP'] };
  b.report.memoryBudget.summary.incompletePhases = 1;
  const result = compareMMFF94SessionMetrology([session('31'), b, session('33', 4)]);
  const cell = result.sessions.find(item => item.runId === '32').cells[0];
  assert.equal(cell.status, 'supported');
  assert.equal(cell.memory.warm.status, 'incomplete');
  assert.equal(result.summaries[0].pairedBatchDeltaMs.status, 'complete');
  const memory = result.memoryMatrix.find(item => item.runId === '32' && item.repeat === 1 && item.position === 1 &&
    item.slots === 1 && item.wave === 2);
  assert.equal(memory.status, 'incomplete');
  assert.equal(memory.observedCount, 1);
});

test('uses the exactly-once support matrix to show missing and duplicate measurements', () => {
  const missing = session('41', 1);
  missing.report.repeatedWarmRounds.splice(0, 1);
  const missingResult = compareMMFF94SessionMetrology([missing, session('42', 2), session('43', 3)]);
  const missingCell = missingResult.sessions[0].cells[0];
  assert.equal(missingResult.status, 'paired-timing-withheld');
  assert.equal(missingCell.status, 'missing');
  assert.ok(missingResult.supportMatrix.filter(item => item.runId === '41' && item.repeat === 1 && item.position === 1)
    .filter(item => ['coldPoolStartBatchMs', 'warmBatchMs'].includes(item.metric))
    .every(item => item.status === 'missing' && item.observedCount === 0));
  const duplicate = session('51', 1);
  duplicate.report.repeatedWarmRounds.splice(1, 0, structuredClone(duplicate.report.repeatedWarmRounds[0]));
  const duplicateResult = compareMMFF94SessionMetrology([duplicate, session('52', 2), session('53', 3)]);
  assert.equal(duplicateResult.sessions[0].cells[0].status, 'duplicate');
  assert.ok(duplicateResult.supportMatrix.filter(item => item.runId === '51' && item.repeat === 1 && item.position === 1 &&
    item.metric === 'coldPoolStartBatchMs').every(item => item.status === 'duplicate' && item.observedCount === 2));
  assert.ok(duplicateResult.memoryMatrix.some(item => item.runId === '51' && item.repeat === 1 && item.position === 1 &&
    item.status === 'duplicate' && item.scheduleCount === 2));
  assert.equal(duplicateResult.matrixAudit.identityExactlyOnce, true);
  assert.equal(duplicateResult.matrixAudit.duplicateObservationCells > 0, true);
});

test('rejects fewer than three sessions, repeated run IDs, copied inputs and scope drift', () => {
  assert.throws(() => compareMMFF94SessionMetrology([session('61'), session('62')]),
    { code: 'INVALID_SESSION_METROLOGY_INPUT' });
  assert.throws(() => compareMMFF94SessionMetrology([session('61'), session('61'), session('63')]),
    { code: 'REPEATED_SESSION_INPUT' });
  const copied = session('72');
  const relabeledCopy = structuredClone(copied);
  relabeledCopy.report.runId = '73';
  assert.throws(() => compareMMFF94SessionMetrology([session('71'), copied, relabeledCopy]),
    { code: 'REPEATED_SESSION_INPUT' });
  const drift = session('83');
  drift.report.jobs[0] = 'different';
  assert.throws(() => compareMMFF94SessionMetrology([session('81'), session('82', 2), drift]),
    { code: 'INVALID_SESSION_METROLOGY_INPUT' });
});

test('rejects parity, order and timing mismatches before reporting performance', () => {
  for (const mutate of [
    report => { report.repeatedWarmRounds[0].poolStart.sameXYZ = 7; },
    report => { report.repeatedWarmRounds[0].poolStart.orderIdentity = '["other"]'; },
    report => { report.repeatedWarmRounds[0].poolStart.warmReplyMs[0] += 1; },
    report => { report.repeatedWarmRounds[0].elapsedMs = null; },
    report => { report.repeatedWarmRounds[0].order = [4, 1, 2]; }
  ]) {
    const changed = session('92'); mutate(changed.report);
    const result = compareMMFF94SessionMetrology([session('91'), changed, session('93', 3)]);
    assert.equal(result.sessions[1].cells[0].status === 'supported', false);
    assert.equal(result.summaries[0].pairedBatchDeltaMs.status, 'withheld');
  }
});

test('keeps observer-off memory distinct from missing memory while timing remains eligible', () => {
  const disableObserver = (item) => {
    item.report.processMemorySamplingEnabled = false;
    item.report.memoryBudget.summary = { phases: 0, checkpoints: 0, incompletePhases: 0,
      sampleFailures: {}, setupErrors: [] };
    item.report.memoryBudget.observer.enabled = false;
    for (const batch of item.report.batches) batch.memory = { label: batch.memory.label,
      complete: false, skipped: true, observerEnabled: false };
    for (const row of item.report.repeatedWarmRounds) {
      row.memory = { label: row.memory.label, complete: false, skipped: true, observerEnabled: false };
      row.poolStartMemory = { label: row.poolStartMemory.label, complete: false, skipped: true, observerEnabled: false };
      row.poolStart.memory = structuredClone(row.poolStartMemory);
    }
    item.report.cancellation.memory = { label: 'pool-start-slots-2-wave-1', complete: false,
      skipped: true, observerEnabled: false };
    item.report.beforeWorkers = { label: 'before-workers', skipped: true, observerEnabled: false };
    item.report.afterTermination = { label: 'after-termination', skipped: true, observerEnabled: false };
    return item;
  };
  const result = compareMMFF94SessionMetrology([disableObserver(session('100')), disableObserver(session('101', 3)),
    disableObserver(session('102', 6))]);
  assert.equal(result.sessions[1].cells[0].status, 'supported');
  assert.equal(result.sessions[1].cells[0].memory.cold.status, 'observer-off');
  assert.equal(result.sessions[1].cells[0].memory.warm.status, 'observer-off');
  assert.equal(result.memoryMatrix.filter(row => row.runId === '101').every(row => row.status === 'observer-off'), true);
  assert.equal(result.status, 'paired-timing-complete');
});

test('keeps wrong memory labels and oversized report records out of eligible summaries', () => {
  const wrongLabel = session('111', 1);
  wrongLabel.report.repeatedWarmRounds[0].poolStartMemory.label = 'warm-compute-slots-1-wave-2';
  const result = compareMMFF94SessionMetrology([wrongLabel, session('112', 2), session('113', 3)]);
  const cold = result.memoryMatrix.find(row => row.runId === '111' && row.repeat === 1 && row.position === 1 && row.wave === 1);
  assert.equal(cold.status, 'wrong-label');
  assert.equal(result.sessions[0].cells[0].status, 'supported');
  const contradiction = session('121', 2);
  contradiction.report.repeatedWarmRounds[0].poolStart.memory = { label: 'wrong-copy', complete: true };
  const conflicted = compareMMFF94SessionMetrology([contradiction, session('122', 3), session('123', 4)]);
  const conflictingMemory = conflicted.memoryMatrix.find(row => row.runId === '121' && row.repeat === 1 &&
    row.position === 1 && row.wave === 1);
  assert.equal(conflictingMemory.status, 'contradictory-memory-copy');
  assert.equal(conflicted.sessions[0].cells[0].status, 'supported');
  const oversized = session('122', 4);
  oversized.report.unused = 'x'.repeat(1048576);
  assert.throws(() => compareMMFF94SessionMetrology([session('131'), oversized, session('133', 5)]),
    { code: 'INVALID_SESSION_METROLOGY_INPUT' });
});
