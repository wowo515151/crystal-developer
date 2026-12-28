import test from 'node:test';
import assert from 'node:assert/strict';
import { qualifyMMFF94MemoryPhases } from '../scripts/qualify-mmff94-memory-phases.mjs';

const repeatedOrders = [[1, 2, 4], [4, 1, 2], [2, 4, 1]];
const phase = label => ({ label, complete: true, sampleCount: 2 });

function fixture(enabled = true) {
  const batches = [];
  for (const slots of [1, 2, 4]) {
    batches.push({ slots, policy: 'fresh', memory: phase(`fresh-worker-slots-${slots}-wave-1`) });
    batches.push({ slots, policy: 'pool-start', memory: phase(`pool-start-slots-${slots}-wave-1`) });
    batches.push({ slots, policy: 'reused', memory: phase(`warm-compute-slots-${slots}-wave-2`) });
  }
  const repeatedWarmRounds = repeatedOrders.flatMap((order, repeatIndex) => order.map((slots, position) => ({
    repeat: repeatIndex + 1,
    position: position + 1,
    slots,
    poolStartMemory: phase(`pool-start-slots-${slots}-wave-1`),
    memory: phase(`warm-compute-slots-${slots}-wave-2`)
  })));
  return {
    processMemorySamplingEnabled: enabled,
    memoryBudget: { observer: { enabled }, summary: { phases: enabled ? 28 : 0, checkpoints: enabled ? 8 : 0 } },
    beforeWorkers: enabled ? { hostMemory: { label: 'before-workers' } } :
      { label: 'before-workers', skipped: true, observerEnabled: false },
    afterTermination: enabled ? { hostMemory: { label: 'after-termination' } } :
      { label: 'after-termination', skipped: true, observerEnabled: false },
    cancellation: { memory: phase('pool-start-slots-2-wave-1') },
    batches,
    repeatedWarmRounds,
    memorySchedule: { initialSlotCounts: [1, 2, 4], repeatedOrders, expectedPhases: 28 }
  };
}

test('accounts for 28 phases with unique session, repeat, slot, and wave identity', () => {
  const result = qualifyMMFF94MemoryPhases(fixture(), 'run-17.1');
  assert.equal(result.accounted, 28);
  assert.equal(result.identityUnique, true);
  assert.equal(result.orderValid, true);
  assert.deepEqual(result.counts, { complete: 28, incomplete: 0, missing: 0, 'observer-off': 0 });
  assert.equal(result.rows.filter(row => row.repeat > 0 && row.wave === 1).length, 9);
  assert.equal(result.rows.every(row => row.sessionId === 'run-17.1'), true);
});

test('reports a missing repeated pool-start phase without losing its timing row', () => {
  const report = fixture();
  delete report.repeatedWarmRounds[4].poolStartMemory;
  const result = qualifyMMFF94MemoryPhases(report, 'run-17.1');
  assert.equal(result.accounted, 28);
  assert.equal(result.counts.missing, 1);
  assert.equal(result.counts['observer-off'], 0);
  assert.equal(result.rows.find(row => row.repeat === 2 && row.slots === 1 && row.wave === 1)?.status, 'missing');
});

test('distinguishes observer-off from a missing observer outcome', () => {
  const report = fixture(false);
  report.cancellation.memory = null;
  const result = qualifyMMFF94MemoryPhases(report, 'run-18.1');
  assert.deepEqual(result.counts, { complete: 0, incomplete: 0, missing: 0, 'observer-off': 28 });
});

test('detects reordered repeated measurements and mismatched phase labels', () => {
  const report = fixture();
  [report.repeatedWarmRounds[0], report.repeatedWarmRounds[1]] =
    [report.repeatedWarmRounds[1], report.repeatedWarmRounds[0]];
  report.batches[0].memory.label = 'pool-start-slots-1-wave-1';
  const result = qualifyMMFF94MemoryPhases(report, 'run-19.1');
  assert.equal(result.orderValid, false);
  assert.equal(result.rows.find(row => row.label === 'fresh-worker-slots-1-wave-1').labelMatches, false);
  assert.ok(result.orderIssues.length >= 2);
});

test('detects an omitted final repeated row and keeps its phase explicitly missing', () => {
  const report = fixture();
  report.repeatedWarmRounds.pop();
  const result = qualifyMMFF94MemoryPhases(report, 'run-20.1');
  assert.equal(result.accounted, 28);
  assert.equal(result.orderValid, false);
  assert.equal(result.counts.missing, 2);
});

test('rejects a wrong label and an extra phase attempt', () => {
  const wrongLabel = fixture();
  wrongLabel.batches[0].memory.label = 'fresh-slots-1-wave-1';
  assert.equal(qualifyMMFF94MemoryPhases(wrongLabel, 'run-21.1').accountingComplete, false);
  const extraAttempt = fixture();
  extraAttempt.memoryBudget.summary.phases = 29;
  const result = qualifyMMFF94MemoryPhases(extraAttempt, 'run-22.1');
  assert.equal(result.extraPhaseCount, 1);
  assert.equal(result.phaseCounterValid, false);
  assert.equal(result.accountingComplete, false);
});

test('rejects a truncated schedule even when observation is off', () => {
  const report = fixture(false);
  report.memorySchedule.repeatedOrders.pop();
  const result = qualifyMMFF94MemoryPhases(report, 'run-23.1');
  assert.equal(result.scheduleValid, false);
  assert.equal(result.accountingComplete, false);
});

test('does not infer observer-off from missing flags', () => {
  const report = fixture(false);
  delete report.processMemorySamplingEnabled;
  assert.throws(() => qualifyMMFF94MemoryPhases(report, 'run-24.1'), /MEMORY_PHASE_SCHEDULE/);
});
