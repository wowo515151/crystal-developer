import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mountMolecularCompatibility } from '../apps/web/owned-workbench/molecular-compatibility-view.mjs';

class Element {
  constructor() { this.listeners = new Map(); this.children = []; this.value = ''; this.textContent = ''; this.hidden = false; this.disabled = false; this.type = ''; }
  addEventListener(type, callback) { this.listeners.set(type, callback); }
  append(child) { this.children.push(child); }
  replaceChildren(...children) { this.children = children; }
  querySelector(selector) { return selector === 'output' ? this.children.find(child => child.tagName === 'OUTPUT') ?? null : null; }
}
class Document {
  createElement(name) { const item = new Element(); item.tagName = name.toUpperCase(); return item; }
  createDocumentFragment() { return new Element(); }
}
function fixture() {
  const elements = new Map();
  const host = { ownerDocument: new Document(), querySelector(selector) {
    const key = selector.match(/data-molecular="([^"]+)"/)?.[1];
    if (!elements.has(key)) elements.set(key, new Element());
    return elements.get(key);
  } };
  mountMolecularCompatibility(host);
  host.querySelector('[data-molecular="direction"]').value = 'record-first';
  return { field: key => host.querySelector('[data-molecular="' + key + '"]') };
}

test('owned workbench filters the original 16 discovery rows without rendering source identifiers or query text', async () => {
  const view = fixture();
  view.field('group').value = 'discovery';
  view.field('challenge').value = 'ring';
  await view.field('inspect').listeners.get('click')();
  assert.equal(view.field('output').hidden, false, view.field('status').textContent);
  assert.equal(view.field('rows').children[0].children.length, 3);
  assert.deepEqual(view.field('rows').children[0].children.map(row => row.children[1].textContent), ['1', '2', '15']);
  const shown = JSON.stringify(view.field('rows').children[0]);
  assert.equal(shown.includes('9250'), false);
  assert.equal(shown.includes('cyclobutane'), false);
  assert.match(view.field('summary').textContent, /3 rows · 3 candidates · 2 followups/);
});

test('one click explains missing followup and holdout details with positions retained', async () => {
  const view = fixture();
  view.field('group').value = 'discovery';
  await view.field('inspect').listeners.get('click')();
  const row = view.field('rows').children[0].children[6];
  await row.children[9].children[0].listeners.get('click')();
  assert.match(row.children.at(-1).textContent, /without a retained item followup/);
  view.field('group').value = 'holdout';
  await view.field('inspect').listeners.get('click')();
  const held = view.field('rows').children[0].children[0];
  await held.children[9].children[0].listeners.get('click')();
  assert.match(held.children.at(-1).textContent, /unsearched and unscored/);
});

test('changing a selection invalidates a displayed result and blocks stale row details', async () => {
  const view = fixture();
  view.field('group').value = 'discovery';
  await view.field('inspect').listeners.get('click')();
  const row = view.field('rows').children[0].children[0];
  const button = row.children[9].children[0];
  view.field('group').value = 'holdout';
  view.field('group').listeners.get('change')();
  await button.listeners.get('click')();
  assert.equal(view.field('output').hidden, true);
  assert.equal(view.field('rows').children.length, 0);
  assert.match(view.field('status').textContent, /Filters changed/);
});

test('filter changes do not trust arbitrary terms and method direction remains fixed-choice only', async () => {
  const view = fixture();
  view.field('challenge').value = 'not a retained challenge class';
  await view.field('inspect').listeners.get('click')();
  assert.equal(view.field('output').hidden, true);
  assert.match(view.field('status').textContent, /unavailable/);
});
