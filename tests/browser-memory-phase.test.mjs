import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { test } from 'node:test';

// Exercise only the host-side accounting closure. No page, network, procfs or solver.
const source = readFileSync(new URL('../scripts/check-pubchem-mmff94-performance.mjs', import.meta.url), 'utf8');
const start = source.indexOf('function createChromeMemoryBudget(');
const stop = source.indexOf('// Installed before application code.', start);
assert.ok(start > 0 && stop > start);

function observer() {
  let tick, reads = 0, delayed;
  const context = {
    setInterval(callback, ms) { assert.equal(ms, 20); tick = callback; return 1; },
    clearInterval() { tick = null; },
    async chromeSessionBudgetSample() {
      const ordinal = ++reads;
      if (delayed) await delayed;
      const rssKiB = 100 * ordinal;
      return { atMs: ordinal * 20, pidsListed: 1, processes: [{ key: '10:8', pid: 10, rssKiB, hwmKiB: rssKiB }],
        rssSumKiB: rssKiB, vanishedBeforeRead: 0, invalidRecords: [], inaccessible: [], readErrors: [] };
    }
  };
  const budget = runInNewContext(source.slice(start, stop) + '\ncreateChromeMemoryBudget(10)', context,
    { timeout: 1000, contextCodeGeneration: { strings: false, wasm: false } });
  return { budget, reads: () => reads, tick: () => tick(), delay() {
    let release;
    delayed = new Promise(resolve => { release = resolve; });
    return () => { delayed = null; release(); };
  } };
}
const label = 'warm-compute-slots-2-wave-1';

test('each warm slot count occupies every dispatch position once', () => {
  const schedule = JSON.parse(source.match(/const slotOrders = (\[.*\]);/)[1]);
  assert.equal(schedule.length, 3);
  for (const row of schedule) assert.deepEqual([...row].sort(), [1, 2, 4]);
  for (const i of [0, 1, 2]) assert.deepEqual(schedule.map(row => row[i]).sort(), [1, 2, 4]);
});

test('a poll begun before the final reply cannot stand in for the closing read', async () => {
  const { budget, tick, delay, reads } = observer();
  try {
    tick();
    assert.equal(reads(), 0);
    assert.ok((await budget.begin(label)).ok);
    assert.equal(reads(), 1);
    const release = delay();
    tick();
    tick();
    const ending = budget.end(label);
    assert.equal(reads(), 2);
    release();
    const { phase } = await ending;
    assert.equal(phase.complete, true);
    assert.equal(phase.sampleCount, 3);
    assert.equal(phase.maxSampledAggregateRssKiB, 300);
    assert.equal(phase.sumObservedProcessVmHwmIncreaseKiB, 200);
    assert.equal(phase.simultaneousPeakClaim, false);
    tick();
    assert.equal(reads(), 3);
  } finally { budget.stop(); }
});

test('teardown closes an interrupted phase as incomplete', async () => {
  const { budget } = observer();
  try {
    assert.ok((await budget.begin(label)).ok);
    assert.equal((await budget.end('pool-start-slots-1-wave-1')).ok, false);
    const partial = await budget.finishActive();
    assert.equal(partial.complete, false);
    assert.deepEqual([...partial.sampleErrors], ['MISSING_END_MARKER']);
    assert.equal(budget.summary().incompletePhases, 1);
    assert.equal(await budget.finishActive(), null);
  } finally { budget.stop(); }
});

test('procfs counters distinguish missing, malformed and inconsistent observations without leaking status text', () => {
  const from = source.indexOf('function processMemoryFields(');
  const to = source.indexOf('async function chromeSessionBudgetSample(', from);
  assert.ok(from > 0 && to > from);
  const fields = runInNewContext(source.slice(from, to) + '\nprocessMemoryFields', {},
    { timeout: 1000, contextCodeGeneration: { strings: false, wasm: false } });
  const valid = 'VmRSS:\t 0 kB\nVmHWM:\t 12 kB\n';
  assert.deepEqual({ ...fields(valid) }, { rssKiB: 0, hwmKiB: 12 });
  for (const [status, code] of [
    ['State:\tZ (zombie)\n', 'VM_ABSENT_ZOMBIE'], ['State:\tS (sleeping)\n', 'VM_ABSENT'],
    ['VmHWM: 1 kB\n', 'RSS_MISSING'], ['VmRSS: 9 kB\n', 'HWM_MISSING'],
    [valid + valid, 'VM_DUPLICATE'], ['VmRSS:\n 3 kB\nVmHWM: 2 kB\n', 'RSS_INVALID'],
    ['VmRSS: 2 kB\nVmHWM: 3 MB\n', 'HWM_INVALID'],
    ['VmRSS: 9 kB\nVmHWM: 8 kB\n', 'HWM_BELOW_RSS'],
    ['VmRSS: 0 kB\nVmHWM: 9007199254740992 kB\n', 'HWM_INVALID']
  ]) assert.deepEqual({ ...fields('Name: private-name\n' + status) }, { invalid: 'PROC_STATUS_' + code });
});
