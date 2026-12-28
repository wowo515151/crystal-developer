import assert from 'node:assert/strict';
import { test } from 'node:test';
import { summarizeRepeatedWarmRounds, summarizePoolStartPairs } from '../scripts/summarize-mmff94-warm-samples.mjs';

const orders = [[1,2,4],[4,1,2],[2,4,1]];
const schedule = orders.flatMap((order, repeat) => order.map((slots, position) => ({repeat:repeat+1,position:position+1,slots,order})));
const samples = () => schedule.map((row, index) => ({...row,elapsedMs:20 + row.slots * 10 + row.repeat * 5,
  completed:8,sameXYZ:8,maxDifference:0.00001,withinTolerance:true,replyMs:Array(8).fill(index)}));

test('reports count, median, nearest-rank p95 and parity by worker cohort', () => {
  const raw = samples();
  const before = structuredClone(raw);
  const summary = summarizeRepeatedWarmRounds(raw,8);
  assert.equal(summary.status,'complete');
  assert.equal(summary.browserSessionCount,1);
  assert.equal(summary.groups.length,3);
  assert.deepEqual(summary.groups.map(group=>[group.slots,group.count,group.medianMs,group.p95NearestRankMs]),
    [[1,3,40,45],[2,3,50,55],[4,3,70,75]]);
  assert(summary.groups.every(group=>group.parityStatus==='passed'));
  assert.equal(summary.p95Definition,'Nearest rank: sort ascending and take the 1-based rank ceil(0.95 × n).');
  assert.equal(summary.throughputInference,false);
  assert.equal(summary.hardwareInference,false);
  assert.deepEqual(raw,before);
});

test('retains incomplete timing and parity as distinct states', () => {
  const missingSample = samples();
  missingSample.splice(0,1);
  const incomplete = summarizeRepeatedWarmRounds(missingSample,8);
  assert.equal(incomplete.status,'incomplete');
  assert.equal(incomplete.groups[0].count,2);
  assert.equal(incomplete.groups[0].missingSampleCount,1);
  assert.equal(incomplete.groups[0].parityStatus,'missing');

  const missingParity = samples();
  delete missingParity[0].sameXYZ;
  assert.equal(summarizeRepeatedWarmRounds(missingParity,8).groups[0].parityStatus,'missing');
  const failedParity = samples();
  failedParity[0].withinTolerance = false;
  assert.equal(summarizeRepeatedWarmRounds(failedParity,8).groups[0].parityStatus,'failed');
});

test('rejects invalid, duplicate and reordered warm schedule entries', () => {
  const reordered = samples();
  [reordered[0],reordered[1]] = [reordered[1],reordered[0]];
  assert.throws(() => summarizeRepeatedWarmRounds(reordered,8),{code:'INVALID_WARM_SAMPLES'});
  const duplicate = samples();
  duplicate[1] = {...duplicate[0]};
  assert.throws(() => summarizeRepeatedWarmRounds(duplicate,8),{code:'INVALID_WARM_SAMPLES'});
  const invalidTime = samples();
  invalidTime[0].elapsedMs = Infinity;
  assert.throws(() => summarizeRepeatedWarmRounds(invalidTime,8),{code:'INVALID_WARM_SAMPLES'});
  const invalidOrder = samples();
  invalidOrder[0].order = [1,4,2];
  assert.throws(() => summarizeRepeatedWarmRounds(invalidOrder,8),{code:'INVALID_WARM_SAMPLES'});
  const sparseOrder = samples();
  sparseOrder[0].order = [1,,4];
  assert.throws(() => summarizeRepeatedWarmRounds(sparseOrder,8),{code:'INVALID_WARM_SAMPLES'});
});

test('retains paired pool-start elapsed, order, replies, parity and memory as separate fields', () => {
  const raw = samples();
  for (const row of raw) row.poolStart = { elapsedMs: row.elapsedMs - 2, orderIdentity: '["A","B"]',
    poolStartReplyMs: [3,4,5,6,7,8,9,10], warmReplyMs: [...row.replyMs],
    maxEnergyDifference: 0.00001, energyTolerance: 0.0001, sameXYZ: 8, completed: 8,
    memory: { used: 123 } };
  const paired = summarizePoolStartPairs(raw, 8);
  assert.equal(paired.length, 9);
  assert(paired.every(row => row.status === 'passed' && row.poolStartElapsedMs > 0 &&
    row.warmElapsedMs > 0 && row.orderIdentity === '["A","B"]' &&
    row.replyDistribution.poolStart.length === 8 && row.replyDistribution.warm.length === 8 &&
    row.energyParity.passed && row.xyzParity.passed && row.memory.used === 123));
  const inflatedTolerance=structuredClone(raw);
  inflatedTolerance[0].poolStart.maxEnergyDifference=0.001;
  inflatedTolerance[0].poolStart.energyTolerance=1;
  assert.equal(summarizePoolStartPairs(inflatedTolerance,8)[0].status,'failed');
  assert.equal(summarizePoolStartPairs(raw,8,null,0.0001)[0].status,'passed');
});

test('withholds paired timings on energy or XYZ mismatch and leaves legacy fields unknown', () => {
  const raw = samples();
  raw[0].poolStart = { elapsedMs: 15, orderIdentity: '["A","B"]', poolStartReplyMs: Array(8).fill(1),
    warmReplyMs: [...raw[0].replyMs], maxEnergyDifference: 0.2, energyTolerance: 0.0001,
    sameXYZ: 8, completed: 8, memory: null };
  raw[1].poolStart = { elapsedMs: 14, orderIdentity: '["A","B"]', poolStartReplyMs: Array(8).fill(1),
    warmReplyMs: [...raw[1].replyMs], maxEnergyDifference: 0, energyTolerance: 0.0001,
    sameXYZ: 7, completed: 8, memory: { used: 99 } };
  delete raw[2].poolStart;
  const paired = summarizePoolStartPairs(raw, 8);
  assert.equal(paired[0].status, 'failed');
  assert.equal(paired[0].poolStartElapsedMs, null);
  assert.equal(paired[0].warmElapsedMs, null);
  assert.equal(paired[1].poolStartElapsedMs, null);
  assert.equal(paired[1].warmElapsedMs, null);
  assert.equal(paired[1].memory.used, 99);
  assert.equal(paired[2].status, 'unknown');
  assert.equal(paired[2].poolStartElapsedMs, null);
  assert.equal(paired[2].memory, null);
  const disagree=structuredClone(raw);
  disagree[3].poolStart={elapsedMs:15,orderIdentity:'["A","B"]',poolStartReplyMs:Array(8).fill(1),
    warmReplyMs:[...disagree[3].replyMs],maxEnergyDifference:0,energyTolerance:0.0001,sameXYZ:8,completed:8};
  disagree[3].replyMs[0]=777;
  assert.equal(summarizePoolStartPairs(disagree,8)[3].status,'failed');
  const missingElapsed=structuredClone(raw);
  missingElapsed[4].poolStart={elapsedMs:null,orderIdentity:'["A","B"]',poolStartReplyMs:Array(8).fill(1),
    warmReplyMs:[...missingElapsed[4].replyMs],maxEnergyDifference:0,energyTolerance:0.0001,sameXYZ:8,completed:8};
  assert.equal(summarizePoolStartPairs(missingElapsed,8)[4].warmElapsedMs,null);
});
