import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { mountMolecularCompatibility } from '../apps/web/owned-workbench/molecular-compatibility-view.mjs';

class Element {
  constructor() { this.listeners = new Map(); this.children = []; this.value = ''; this.textContent = ''; this.hidden = false; this.disabled = false; this.files = []; }
  addEventListener(type, callback) { this.listeners.set(type, callback); }
  append(child) { this.children.push(child); }
  replaceChildren(...children) { this.children = children; }
}
class Document {
  createElement() { return new Element(); }
  createDocumentFragment() { return new Element(); }
}
const flatten = item => [item.textContent, ...(item.children ?? []).flatMap(flatten)].join(' ');

function fixture() {
  const elements = new Map();
  const host = { ownerDocument: new Document(), querySelector(selector) {
    const key = selector.match(/data-molecular="([^"]+)"/)?.[1];
    if (!elements.has(key)) elements.set(key, new Element());
    return elements.get(key);
  } };
  mountMolecularCompatibility(host);
  return { field: key => host.querySelector('[data-molecular="' + key + '"]') };
}

const receiptText = readFileSync(new URL('../../.runtime/molecular-identity-structure-followup-20261226-v3/receipt.json', import.meta.url), 'utf8');

test('workbench renders ordered record-first duplicates and item-specific rights failures from supplied receipt text', async () => {
  const view = fixture();
  view.field('receipt-text').value = receiptText;
  view.field('direction').value = 'record-first';
  view.field('selectors').value = '9250\n9250\n145068\ndoes-not-exist';
  await view.field('inspect').listeners.get('click')();
  assert.equal(view.field('output').hidden, false);
  assert.equal(view.field('rows').children.length, 1);
  const report = flatten(view.field('rows'));
  assert.match(report, /request-1/);
  assert.match(report, /Duplicate of request-1/);
  assert.match(report, /SOURCE_RIGHTS_UNASSESSED/);
  assert.match(report, /Obtain item-specific terms and permission/);
  assert.match(report, /SOURCE_RECORD_UNAVAILABLE/);
  assert.match(view.field('summary').textContent, /4 ordered requests · 1 duplicates · 2 retrieved/);
});

test('workbench method-first closes all blocked selectors without claiming molecule retrieval', async () => {
  const view = fixture();
  view.field('receipt-text').value = receiptText;
  view.field('direction').value = 'method-first';
  view.field('selectors').value = 'pair-distance-histogram@1\nopenchemlib-mmff94';
  await view.field('inspect').listeners.get('click')();
  assert.equal(view.field('output').hidden, false);
  assert.match(view.field('summary').textContent, /2 ordered requests · 0 duplicates · 0 retrieved · 8 distinct source records · 0 eligible/);
  const report = flatten(view.field('rows'));
  assert.match(report, /ineligible/);
  assert.equal((report.match(/record \d+:/g) ?? []).length, 16);
  assert.equal((report.match(/SOURCE_RIGHTS_UNASSESSED/g) ?? []).length, 18);
  assert.match(view.field('limits').textContent, /Aggregate rights notice does not grant reuse permission/);
});

test('clearing the view removes supplied receipt text and rendered result', async () => {
  const view = fixture();
  view.field('receipt-text').value = receiptText;
  view.field('direction').value = 'record-first';
  view.field('selectors').value = '9250';
  await view.field('inspect').listeners.get('click')();
  await view.field('clear').listeners.get('click')();
  assert.equal(view.field('receipt-text').value, '');
  assert.equal(view.field('output').hidden, true);
  assert.equal(view.field('rows').children.length, 0);
});

test('workbench accepts the caller-selected local receipt file with exact byte limit', async () => {
  const view = fixture();
  view.field('receipt-file').files = [{ size: Buffer.byteLength(receiptText), text: async () => receiptText }];
  view.field('direction').value = 'method-first';
  view.field('selectors').value = 'pair-distance-histogram@1';
  await view.field('inspect').listeners.get('click')();
  assert.equal(view.field('output').hidden, false);
  assert.match(view.field('summary').textContent, /8 distinct source records/);
});
