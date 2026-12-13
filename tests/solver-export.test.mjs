import assert from 'node:assert/strict';
import test from 'node:test';
import { downloadSolverResultJson } from '../dataviewer/solvers/solver-export.mjs';

function fixture({ clickError = null } = {}) {
  const events = [];
  const pending = [];
  const result = { summary: 'fixture', metrics: [{ label: 'E', value: -1, units: 'eV' }] };
  const blobApi = class {
    constructor(parts, options) { this.parts = parts; this.options = options; }
  };
  const URLApi = {
    createObjectURL(blob) { events.push(['create', blob]); return 'blob:fixture'; },
    revokeObjectURL(url) { events.push(['revoke', url]); },
  };
  const link = {
    click() { events.push(['click', this.href, this.download]); if (clickError) throw clickError; },
    remove() { events.push(['remove']); },
  };
  const documentRef = {
    body: { append(node) { events.push(['append', node]); } },
    createElement(tag) { events.push(['element', tag]); return link; },
  };
  const schedule = (callback, delay) => { pending.push({ callback, delay }); events.push(['schedule', delay]); };
  const run = value => downloadSolverResultJson(value, { BlobConstructor: blobApi, URLApi, documentRef, schedule });
  return { events, pending, result, run };
}

test('export leaves the object URL valid after click and revokes it after the handoff delay', () => {
  const f = fixture();
  assert.equal(f.run(f.result), true);
  const clickAt = f.events.findIndex(event => event[0] === 'click');
  assert.equal(f.events[clickAt][1], 'blob:fixture');
  assert.equal(f.events.some(event => event[0] === 'revoke'), false);
  assert.deepEqual(f.pending.map(item => item.delay), [1000]);
  assert.equal(f.events.some(event => event[0] === 'remove'), true);
  f.pending[0].callback();
  assert.deepEqual(f.events.at(-1), ['revoke', 'blob:fixture']);
  const blob = f.events.find(event => event[0] === 'create')[1];
  assert.equal(blob.options.type, 'application/json');
  assert.equal(blob.parts[0], JSON.stringify(f.result, null, 2) + '\n');
});

test('export removes the temporary link and schedules URL cleanup when click throws', () => {
  const expected = new Error('synthetic click failure');
  const f = fixture({ clickError: expected });
  assert.throws(() => f.run(f.result), error => error === expected);
  assert.equal(f.events.some(event => event[0] === 'remove'), true);
  assert.deepEqual(f.pending.map(item => item.delay), [1000]);
});

test('no result creates no download resources', () => {
  const f = fixture();
  assert.equal(f.run(null), false);
  assert.deepEqual(f.events, []);
  assert.deepEqual(f.pending, []);
});
