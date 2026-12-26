import assert from 'node:assert/strict';
import { test } from 'node:test';
import { compareWarmSessions } from '../scripts/compare-mmff94-warm-sessions.mjs';

// Synthetic timing records only. No browser, molecular computation or hosted input.
function fixture(runId, offset = 0) {
  const repeatedWarmRounds = [[1,2,4], [4,1,2], [2,4,1]].flatMap((order, round) =>
    order.map((slots, position) => ({ repeat:round+1, position:position+1, slots, order,
      created:slots, peak:slots, elapsedMs:offset + slots * 10 + round, completed:8, sameXYZ:8,
      maxDifference:0.0001, withinTolerance:true })));
  return { studyId:'fixed-batch', deviceId:'fixture-host', report:{
    runId, sourceCommit:'a'.repeat(40), buildSHA256:'b'.repeat(64), browser:'Synthetic browser',
    cohort:'example', jobs:['A','B','C','D','C','D','A','B'], baselineReplySHA256:'c'.repeat(64),
    baselineReplyOrder:[0,1,2,3,4,5,6,7], threadsReported:4, isolated:false, sharedArrayBuffer:false,
    processMemorySamplingEnabled:true, toleranceKcalMol:1e-4, repeatedWarmRounds
  } };
}

test('keeps sessions separate, recomputes balanced medians and never ranks devices', () => {
  const input = [fixture('13',20), fixture('12',2), fixture('11',4)];
  input[0].report.warmTimingSummary = { groups:[] };
  const before = structuredClone(input);
  const result = compareWarmSessions(input);
  assert.equal(result.status, 'complete');
  assert.deepEqual(result.groups.map(g => [g.slots,g.sessionCount,g.minimumMs,g.medianMs,g.maximumMs]),
    [[1,3,13,15,31],[2,3,23,25,41],[4,3,43,45,61]]);
  assert.equal(compareWarmSessions(input.slice(0,2)).groups[0].medianMs,22);
  assert.equal(result.hardwareInference,false);
  assert.equal(result.throughputInference,false);
  assert.deepEqual(input,before);
});

test('rejects mismatched scope even when warm rows look identical', () => {
  for (const changes of [{deviceId:'other'}, {studyId:'other'}])
    assert.throws(() => compareWarmSessions([fixture('1'), {...fixture('2'),...changes}]), /differs/);
  for (const change of [{sourceCommit:'d'.repeat(40)}, {buildSHA256:'e'.repeat(64)},
    {baselineReplySHA256:'f'.repeat(64)}, {browser:'Other'}, {cohort:'other'}, {threadsReported:2},
    {processMemorySamplingEnabled:false}, {isolated:true}, {sharedArrayBuffer:true},
    {jobs:['B','A','C','D','C','D','A','B']}]) {
    const other = fixture('2');
    Object.assign(other.report,change);
    assert.throws(() => compareWarmSessions([fixture('1'),other]),/differs/);
  }
});

test('requires bounded, distinct session identities and the exact balanced matrix', () => {
  for (const list of [[], [fixture('1')], [fixture('1'),fixture('1')],
    [fixture('1'),fixture('01')], Array.from({length:33},(_,i)=>fixture(String(i+1)))])
    assert.throws(() => compareWarmSessions(list),{code:'INVALID_WARM_SESSIONS'});
  const a = fixture('2');
  a.report.repeatedWarmRounds.reverse();
  assert.throws(() => compareWarmSessions([fixture('1'),a]),{code:'INVALID_WARM_SAMPLES'});
  const b = fixture('2');
  b.report.baselineReplyOrder.reverse();
  assert.throws(() => compareWarmSessions([fixture('1'),b]),/baseline order/);
});

test('refuses to infer missing dispatch or device provenance from cached summaries', () => {
  for (const field of ['sourceCommit','buildSHA256','threadsReported','browser','toleranceKcalMol',
    'baselineReplySHA256','jobs','isolated','processMemorySamplingEnabled','repeatedWarmRounds']) {
    const input = [fixture('1'),fixture('2')];
    for (const item of input) delete item.report[field];
    assert.throws(() => compareWarmSessions(input),{code:'INVALID_WARM_SESSIONS'});
  }
  const missing = fixture('2');
  delete missing.report.repeatedWarmRounds[4].maxDifference;
  missing.report.warmTimingSummary = { status:'complete' };
  assert.equal(compareWarmSessions([fixture('1'),missing]).status,'withheld');
});

test('withholds all comparisons when a single session loses timing, parity or pool integrity', () => {
  for (const [patch, reason] of [[{elapsedMs:null}, 'incomplete-timing'], [{sameXYZ:7}, 'parity-failed-1'],
    [{withinTolerance:false}, 'parity-failed-1'], [{maxDifference:0.001}, 'unverified-energy-parity'],
    [{maxDifference:null}, 'unverified-energy-parity'], [{created:2}, 'worker-count-mismatch'],
    [{peak:0}, 'worker-count-mismatch'], [null,'incomplete-timing'], ['missing','parity-missing-1']]) {
    const missing = fixture('2');
    const rows = missing.report.repeatedWarmRounds;
    if (patch === null) rows.shift();
    else if (patch === 'missing') delete rows[0].sameXYZ;
    else Object.assign(rows[0],patch);
    const result = compareWarmSessions([fixture('1'),missing,fixture('3')]);
    assert.equal(result.status,'withheld');
    assert.deepEqual(result.groups,[]);
    assert.ok(result.sessions[1].issues.includes(reason));
    assert.equal(result.sessions.length,3);
  }
});
