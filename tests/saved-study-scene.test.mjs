import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createSavedStudyScene } from '../dataviewer/crystal/saved-study-scene.mjs';

const manifest = JSON.parse(readFileSync(new URL('../scripts/owned-workbench-manifest.json', import.meta.url)));
const shard = manifest.assets.find(item => item.path.includes('/structures/'));
const records = JSON.parse(readFileSync(new URL('../' + shard.path, import.meta.url)));
const id = 'jarvis:v11:f9e0a3309f0000d5de1ec9e49c93963109ea45e63f451103f8f6595d2eabf7f5:JVASP-116:structure';
test('exact source scene draws, supports keyboard and clears invalid data', () => {
  const structure = records.find(row => row.id === id), events = {}, calls = [];
  const ctx = new Proxy({}, { get(_target, key) {
    if (key === 'createRadialGradient') return () => ({ addColorStop() {} });
    return (...args) => calls.push([key, ...args]);
  }, set() { return true; } });
  const canvas = { setAttribute() {}, getContext: () => ctx, addEventListener: (name, fn) => { events[name] = fn; } };
  const host = { clientWidth: 400, children: [], replaceChildren() { this.children = []; }, append(child) { this.children.push(child); } };
  const previous = globalThis.document;
  globalThis.document = { createElement: () => canvas };
  try {
    const scene = createSavedStudyScene(host, id), result = scene.show(structure);
    assert.equal(result.atoms, 2);
    assert.equal(calls.filter(call => call[0] === 'lineTo').length, 12);
    assert.equal(calls.filter(call => call[0] === 'arc').length, 2);
    let prevented = false;
    events.keydown({ key: 'ArrowRight', preventDefault() { prevented = true; } });
    assert.ok(prevented); scene.zoom(1.2); scene.reset();
    assert.throws(() => scene.show({ ...structure, id: 'other' }), /exact saved/);
    assert.equal(host.children.length, 0);
    assert.throws(() => scene.show({ ...structure, lattice: { ...structure.lattice, vectors: [[0, 0, 0]] } }));
    assert.equal(host.children.length, 0);
  } finally { globalThis.document = previous; }
});

test('unavailable canvas context clears the scene and reports the failure', () => {
  const structure = records.find(row => row.id === id);
  const host = { children: ['old scene'], replaceChildren() { this.children = []; }, append(child) { this.children.push(child); } };
  const previous = globalThis.document;
  globalThis.document = { createElement: () => ({ setAttribute() {}, getContext: () => null }) };
  try {
    const scene = createSavedStudyScene(host, id);
    assert.throws(() => scene.show(structure), /Canvas rendering is unavailable/);
    assert.deepEqual(host.children, []);
  } finally { globalThis.document = previous; }
});

test('a drawing failure after append clears the partial scene and propagates the error', () => {
  const structure = records.find(row => row.id === id), failure = new Error('Injected drawing failure');
  let appended = false;
  const host = { clientWidth: 400, children: [], replaceChildren() { this.children = []; },
    append(child) { appended = true; this.children.push(child); } };
  const ctx = { setTransform() {}, fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {},
    stroke() { assert.ok(appended); throw failure; } };
  const previous = globalThis.document;
  globalThis.document = { createElement: () => ({ setAttribute() {}, getContext: () => ctx, addEventListener() {} }) };
  try {
    const scene = createSavedStudyScene(host, id);
    assert.throws(() => scene.show(structure), error => error === failure);
    assert.ok(appended);
    assert.deepEqual(host.children, []);
    assert.doesNotThrow(() => scene.reset());
  } finally { globalThis.document = previous; }
});
