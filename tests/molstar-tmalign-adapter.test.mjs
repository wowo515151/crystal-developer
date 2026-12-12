import assert from 'node:assert/strict';
import test from 'node:test';
import { createMolstarTMAlignRunner } from '../dataviewer/solvers/adapters/molstar-tmalign-adapter.mjs';
import { molstarTMSyntheticSelfControl } from '../dataviewer/solvers/adapters/molstar-tmalign-example.mjs';

const pdb = 'REMARK 950 CA-ONLY ALIGNMENT DISPLAY\nATOM      1  CA  UNK A   1       0.000   0.000   0.000  1.00  0.00           C\nATOM      2  CA  UNK B   1       0.000   0.000   0.000  1.00  0.00           C\nEND\n';
const result = { summary: 'CA-only overlay', metrics: [
  { label: 'TM-score A', value: 1, units: 'dimensionless' },
  { label: 'TM-score B', value: 1, units: 'dimensionless' },
  { label: 'Aligned RMSD', value: 0, units: 'Å (input coordinate convention)' },
  { label: 'Aligned length', value: 4, units: 'C-alpha pairs' },
], structure: { format: 'pdb', data: pdb, label: 'CA-only overlay', units: 'Å' },
provenance: { engine: 'Molstar TM-align 5.13.0', method: 'TMAlign.compute', alignmentPairCount: 4 } };

class FakeWorker {
  static last;
  constructor(url, options) { this.url = String(url); this.options = options; this.listeners = new Map(); this.terminated = false; FakeWorker.last = this; }
  addEventListener(name, listener) { const rows = this.listeners.get(name) ?? []; rows.push(listener); this.listeners.set(name, rows); }
  emit(name, value) { for (const listener of this.listeners.get(name) ?? []) listener(value); }
  postMessage(value) { this.request = value; queueMicrotask(() => this.emit('message', { data: { type: 'result', requestId: 1, result } })); }
  terminate() { this.terminated = true; }
}

test('adapter uses the human/script request unchanged and validates returned numeric plus PDB output', async () => {
  const run = createMolstarTMAlignRunner({ WorkerConstructor: FakeWorker, timeoutMs: 500 });
  const value = await run(molstarTMSyntheticSelfControl.input);
  assert.deepEqual(FakeWorker.last.request.input.referenceCoordinatesAngstrom, molstarTMSyntheticSelfControl.input.referenceCoordinatesAngstrom);
  assert.equal(FakeWorker.last.options.type, 'module');
  assert.equal(value.metrics.length, 4);
  assert.equal(value.structure.format, 'pdb');
  assert.equal(value.structure.label, 'CA-only overlay');
  assert.equal(value.provenance.alignmentPairCount, 4);
  assert.equal(FakeWorker.last.terminated, true);
});

test('adapter cancellation terminates its private worker and rejects as AbortError', async () => {
  class QuietWorker extends FakeWorker { postMessage(value) { this.request = value; } }
  const run = createMolstarTMAlignRunner({ WorkerConstructor: QuietWorker, timeoutMs: 500 });
  const controller = new AbortController();
  const pending = run(molstarTMSyntheticSelfControl.input, { signal: controller.signal });
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(QuietWorker.last.terminated, true);
});

test('adapter refuses a worker result whose engine score is non-finite', async () => {
  class InvalidWorker extends FakeWorker {
    postMessage(value) { this.request = value; queueMicrotask(() => this.emit('message', { data: { type: 'result', requestId: 1, result: { ...result, metrics: result.metrics.map((metric, i) => i ? metric : { ...metric, value: Infinity }) } } })); }
  }
  const run = createMolstarTMAlignRunner({ WorkerConstructor: InvalidWorker, timeoutMs: 500 });
  await assert.rejects(run(molstarTMSyntheticSelfControl.input), /finite numeric value/u);
  assert.equal(InvalidWorker.last.terminated, true);
});
