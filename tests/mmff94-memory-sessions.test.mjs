import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareWorkerMemory } from '../scripts/compare-mmff94-memory-sessions.mjs';

function fixture(runId, shift = 0) {
  const observer = { requestedCadenceMs: 20, maximumSessionPidsPerSample: 64,
    checkpointCount: 8, maximumCheckpointProcessRows: 12, maximumMemoryPhases: 28, resultJsonMaximumBytes: 1048576 };
  const summary = { phases: 28, incompletePhases: 0, checkpoints: 8, sampleFailures: {}, setupErrors: [] };
  const memory = (slots, repeat) => ({
    label: 'warm-compute-slots-' + slots + '-wave-2', complete: true,
    sampleCount: 3, maxSampleGapMs: 20.5, invalidProcessRecords: 0, invalidRecordCodes: {},
    processReadErrors: 0, processReadErrorCodes: {}, maxSampledProcessCount: 3, distinctObservedProcessLifetimes: 4,
    maxSampledAggregateRssKiB: 100 * slots + repeat + shift, rssIncludesSharedPages: true,
    aggregateMethod: 'sum of sampled VmRSS across the session PIDs; parallel reads are not atomic',
    sumObservedProcessVmHwmIncreaseKiB: 9999999, maxObservedProcessLifetimeVmHwmKiB: 9999999,
    vanishedBeforeRead: 0, inaccessibleReads: 0, accessFailureCodes: {}, sampleErrors: [], simultaneousPeakClaim: false
  });
  const repeatedWarmRounds = [[1,2,4], [4,1,2], [2,4,1]].flatMap((order, repeat) =>
    order.map((slots, position) => ({ repeat: repeat + 1, position: position + 1, order, slots,
      created: slots, peak: slots, elapsedMs: 10 + slots + repeat, completed: 8, sameXYZ: 8,
      maxDifference: 0, withinTolerance: true, held: null, memory: memory(slots, repeat) })));
  const batches = [1, 2, 4].map(slots => ({ slots, policy: 'reused', created: 0, peak: slots, completed: 8,
    sameXYZ: 8, maxDifference: 0, withinTolerance: true, held: { pssKiB: slots + shift + 2, sampled: 2,
      exitedBeforeRead: 0, hostMemory: { label: 'pool-held', vanishedBeforeRead: 0, pidsListed: 2, inaccessible: [] } } }));
  return { studyId: 'synthetic', deviceId: 'fixture', report: { runId, sourceCommit: '1'.repeat(40),
    buildSHA256: '2'.repeat(64), browser: 'Synthetic', cohort: 'sample', jobs: [...'ABCDEFGH'],
    baselineReplySHA256: '3'.repeat(64), baselineReplyOrder: [0,1,2,3,4,5,6,7], threadsReported: 4, isolated: true,
    sharedArrayBuffer: true, processMemorySamplingEnabled: true, toleranceKcalMol: 1e-4, repeatedWarmRounds,
    batches, memoryBudget: { observer, summary, units: 'Linux procfs kB (KiB)' } } };
}
const sessions = () => [fixture('21'), fixture('22', 10)];
const budget = { basis: 'sampled-session-rss', reference: 'fixture:limit', limitKiB: 212 };
const first = input => input[0].report.repeatedWarmRounds[0];
const report = input => compareWorkerMemory(input, { budget });
test('uses maximum of repeats per run before median across runs; does not rank or enforce', () => {
  const input = sessions(), before = structuredClone(input), result = report(input);
  assert.deepEqual(input, before);
  assert.equal(result.status, 'complete');
  assert.deepEqual(result.groups.map(x => x.sampledRssKiB.median), [107, 207, 407]);
  assert.deepEqual(result.groups.map(x => x.initialIdlePssKiB.median), [8, 9, 11]);
  assert.deepEqual(result.groups.map(x => x.budgetAssessment), ['no-sampled-exceedance','no-sampled-exceedance','observed-exceedance']);
  assert.equal(result.groups[0].pairedTimingDeltaMs, null);
  assert.equal(result.slotRecommendation, null);
  assert.equal(result.budgetEnforced, false);
  assert.equal(result.observerOverheadVerified, false);
  assert.equal(compareWorkerMemory(input).groups[0].budgetAssessment, 'undeclared');
});
test('withholds incomplete pressure without replacing it with an idle value or lifetime HWM', () => {
  for (const patch of [
    { sampleErrors: ['MISSING_END_MARKER'] }, { inaccessibleReads: 1 }, { accessFailureCodes: { EACCES: 1 } },
    { vanishedBeforeRead: 1 }, { processReadErrors: 1 }, { invalidProcessRecords: 1 }, { complete: false },
    { sampleCount: 1 }, { sampleCount: 0 }, { maxSampledProcessCount: 65 }, { maxSampledAggregateRssKiB: null },
    { label: 'pool-start-slots-1-wave-1' }, { maxSampledAggregateRssKiB: 0 }, { maxSampledAggregateRssKiB: 2.1 },
    { maxSampledAggregateRssKiB: Number.MAX_SAFE_INTEGER + 1 }, { maxSampleGapMs: NaN },
    { rssIncludesSharedPages: false }, { simultaneousPeakClaim: true }, { skipped: true }
  ]) {
    const input = sessions(); Object.assign(first(input).memory, patch);
    const result = report(input);
    assert.equal(result.groups[0].sampledRssKiB, null);
    assert.equal(result.groups[0].budgetAssessment, 'withheld');
    assert.equal(result.groups[0].eligibleSessions, 1);
    assert.equal(result.sessions[0].pressure[0].eligibleKiB, null);
    assert.equal(result.groups[0].initialIdlePssKiB.median, 8);
    assert.equal(result.groups[1].sampledRssKiB.median, 207);
  }
});
test('withholds missing or nonmatched idle frames without losing repeated RSS', () => {
  for (const change of [r => r.batches[0].held = null, r => r.batches[0].held.exitedBeforeRead++,
    r => r.batches[0].held.hostMemory.inaccessible.push({ code: 'EPERM' }),
    r => r.batches[0].held.hostMemory.label = 'before-workers',
    r => r.batches[0].policy = 'fresh', r => r.batches.push(r.batches[0])]) {
    const input = sessions(); change(input[0].report);
    const group = report(input).groups[0];
    assert.equal(group.initialIdlePssKiB, null); assert.equal(group.sampledRssKiB.median, 107);
  }
});
test('rejects unlike scope and damaged schedule and retains missing attempts', () => {
  for (const patch of [{ browser: 'Other' }, { buildSHA256: '9'.repeat(64) }, { processMemorySamplingEnabled: false },
    { runId: '22' }, { jobs: [...'ABDEFCHG'] }]) {
    const input = sessions(); Object.assign(input[0].report, patch); assert.throws(() => report(input));
  }
  const reordered = sessions(); first(reordered).order = [2,1,4]; assert.throws(() => report(reordered));
  const partial = sessions(); partial[0].report.repeatedWarmRounds.splice(1,1);
  const result = report(partial);
  assert.equal(result.sessions[0].pressure.length, 9);
  assert.deepEqual(result.groups.map(g => g.sampledRssKiB), [null,null,null]);
  assert.equal(result.sessions[0].pressure[1].problems.includes('missing-round'), true);
});
test('explicit observer limits and independent named budget have separate failure modes', () => {
  const input = sessions();
  assert.equal(compareWorkerMemory(input, { maximumGapMs: 20 }).status, 'withheld');
  assert.equal(compareWorkerMemory(input, { maximumGapMs: 20.5 }).status, 'complete');
  for (const bad of [{ budget: { ...budget, basis: 'pss' } }, { budget: { ...budget, reference: '' } },
    { budget: { ...budget, limitKiB: 0 } }, { maximumGapMs: NaN }, { budgetBytes: 1 }])
    assert.throws(() => compareWorkerMemory(input, bad));
});
test('session-level access gaps and parity override cached summaries', () => {
  for (const edit of [s => s.memoryBudget.summary.incompletePhases++, s => s.memoryBudget.summary.sampleFailures.EACCES = 1,
    s => s.memoryBudget.observer.requestedCadenceMs = 100, s => s.memoryBudget.units = 'bytes',
    s => s.repeatedWarmRounds[0].sameXYZ = 0, s => s.repeatedWarmRounds[0].created = 0,
    s => delete s.memoryBudget]) {
    const input = sessions(); edit(input[0].report); assert.equal(report(input).status, 'withheld');
  }
  const disabled = sessions();
  for (const { report } of disabled) { report.processMemorySamplingEnabled = false; delete report.memoryBudget; }
  assert.equal(report(disabled).groups[0].sampledRssKiB, null);
});
function paired() {
  return sessions().map((s, i) => {
    const observerOff = fixture(String(30+i)), off = observerOff.report;
    off.processMemorySamplingEnabled = false; delete off.memoryBudget;
    for (const r of off.repeatedWarmRounds) { r.memory = { skipped: true }; r.elapsedMs += i === 0 ? -2 : 4; }
    return { ...s, observerOff };
  });
}
test('matched observer-off sessions provide only a signed timing contrast', () => {
  const result = report(paired());
  assert.deepEqual(result.groups[0].pairedTimingDeltaMs, { median: -1, minimum: -4, maximum: 2 });
  assert.equal(result.sessions[0].cells[0].observerOnMinusOffMs, 2);
  const input = paired(); input[0].observerOff.report.repeatedWarmRounds[0].withinTolerance = false;
  const blocked = report(input);
  assert.equal(blocked.groups[0].pairedTimingDeltaMs, null);
  assert.equal(blocked.groups[0].sampledRssKiB.median, 107);
});
test('incomplete observer coverage withholds RSS without erasing a valid timing pair', () => {
  const input = paired();
  input[0].report.memoryBudget.summary.incompletePhases = 1;
  first(input).memory.complete = false;
  const result = report(input);
  assert.equal(result.status, 'withheld');
  assert.equal(result.groups[0].sampledRssKiB, null);
  assert.equal(result.sessions[0].cells[0].maximumObservedRssKiB, null);
  assert.equal(result.sessions[0].cells[0].observerOnMinusOffMs, 2);
  assert.deepEqual(result.groups[0].pairedTimingDeltaMs, { median: -1, minimum: -4, maximum: 2 });
});
test('no partial, overlapping or unlike control pairs', () => {
  for (const edit of [p => delete p.observerOff, p => p.observerOff.report.runId = '21',
    p => p.observerOff.deviceId = 'other', p => p.observerOff.report.processMemorySamplingEnabled = true]) {
    const input = paired(); edit(input[0]); assert.throws(() => report(input));
  }
});
function frames() {
  return [1,2,3].map((sample, i) => ({
    atMs: 200 + i * 20.5, pidsListed: 3, rssSumKiB: 98 + i,
    processes: [{ key: '3:51', pid: 3, rssKiB: 20, hwmKiB: 3000 },
      { key: '5:60', pid: 5, rssKiB: 37 + i, hwmKiB: 4000 },
      { key: sample === 3 ? '8:88' : '7:70', pid: sample === 3 ? 8 : 7, rssKiB: 41, hwmKiB: 5000 }],
    vanishedBeforeRead: 0, inaccessible: [], invalidRecords: [], readErrors: []
  }));
}
test('recomputes labelled frames using phase sums rather than adding lifetime maxima', () => {
  const input = sessions(); first(input).memory.processFrames = frames();
  const audit = report(input);
  assert.equal(audit.sessions[0].pressure[0].frames, 'reconciled');
  assert.equal(audit.sessions[0].pressure[0].eligibleKiB, 100);
  assert.equal(audit.sessions[0].pressure[1].frames, 'summary-only');
  assert.equal(audit.sessions[0].pressure[0].maxGapMs, 20.5);
});
test('partial frames stay visible without a comparison and contradictions fail closed', () => {
  for (const edit of [list => list.pop(), list => list[1].vanishedBeforeRead++,
    list => list[0].inaccessible.push({ code: 'EPERM' }), list => delete list[0].readErrors]) {
    const input = sessions(), list = frames(); edit(list); first(input).memory.processFrames = list;
    const result = report(input);
    assert.equal(result.groups[0].sampledRssKiB, null);
    assert.equal(result.sessions[0].pressure[0].observedKiB, 100);
    assert.equal(result.sessions[0].pressure[0].frames, 'incomplete');
  }
  for (const edit of [list => list[1].processes[1].pid = 3, list => list[1].atMs = list[0].atMs,
    list => list[1].processes[1].rssKiB++, list => list[2].processes[2].key = '8:wrong',
    list => list[0].processes[0].hwmKiB = 2, list => list[0].atMs = 199, list => list[1].atMs = 222,
    list => list.push(...Array(2049).fill(null)), list => list[1].pidsListed = 70]) {
    const input = sessions(), list = frames(); edit(list); first(input).memory.processFrames = list;
    assert.throws(() => report(input));
  }
});
test('preserves threshold crossings from partial frames and rejects sampled controls', () => {
  const input = sessions();
  Object.assign(first(input).memory, { complete: false, maxSampledAggregateRssKiB: 999 });
  const withheld = report(input).groups[0];
  assert.equal(withheld.budgetAssessment, 'withheld');
  assert.deepEqual(withheld.observedAboveLimit,
    [{ runId: '21', repeat: 1, position: 1, observedKiB: 999, eligible: false }]);
  const invalidControl = paired();
  invalidControl[0].observerOff.report.repeatedWarmRounds[0].memory = first(sessions()).memory;
  assert.throws(() => report(invalidControl), /Control contains/);
});
