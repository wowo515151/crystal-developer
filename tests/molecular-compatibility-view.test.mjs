import { molecularQueryCoverage } from '../scripts/report-molecular-query-coverage.mjs';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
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

function projectRuntimeText(relativePath) {
  let directory = dirname(fileURLToPath(import.meta.url));
  while (true) {
    const path = resolve(directory, '.runtime', relativePath);
    if (existsSync(path)) return readFileSync(path, 'utf8');
    const parent = dirname(directory);
    if (parent === directory) break;
    directory = parent;
  }
  throw new Error('Pinned project-root PubChem evidence is unavailable.');
}
const receiptText = projectRuntimeText('molecular-identity-structure-followup-20261226-v3/receipt.json');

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

// Exercise the actual inspection handler with the entire pinned discovery list.
// This checks DOM projection only. No file chooser or browser session is used.
test('workbench keeps provider order for all returned candidates and checks reverse method pairs',async()=>{
  const report=await molecularQueryCoverage();
  const prior=JSON.parse(projectRuntimeText('pubchem-name-discovery-final-20261226-v3/receipt.json'));
  const selectors=prior.discovery.rows.flatMap(row=>row.cids);
  const selected=report.groups[0].rows.filter(row=>row.inspection);
  assert.equal(selectors.length,15);
  const workbench=fixture();
  async function inspect(direction,values){
    workbench.field('receipt-text').value=receiptText;
    workbench.field('direction').value=direction;
    workbench.field('selectors').value=values.join('\r\n');
    await workbench.field('inspect').listeners.get('click')();
    assert.equal(workbench.field('output').hidden,false,workbench.field('status').textContent);
    const [fragment]=workbench.field('rows').children;
    assert.equal(fragment.children.length,values.length);
    return fragment.children.map((tr,index)=>{
      const [id,key,status,failure,checks]=tr.children;
      assert.equal(id.textContent,'request-'+(index+1));
      assert.equal(key.textContent,values[index]);
      return {status:status.textContent,failure:failure.textContent.split(':')[0],
        pairs:checks.children[0].children.map(pair=>pair.textContent)};
    });
  }
  const {methods}=report.compatibility;
  const forward=await inspect('record-first',selectors);
  const retained=new Map();
  for(const [index,row] of forward.entries()){
    const expected=selected[index];
    assert.equal(expected.inspection.position,index+1);
    assert.equal(row.status,expected.inspection.disposition);
    assert.equal(row.failure,expected.inspection.firstFailure);
    assert.deepEqual(row.pairs,methods.map(id=>id+': '+(expected.methodFailures?.[id]??row.failure)));
    if(expected.followedUp)retained.set(selectors[index],expected.methodFailures);
  }
  const reverse=await inspect('method-first',methods);
  for(const [index,row] of reverse.entries()){
    assert.equal(row.pairs.length,retained.size);
    const seen=new Set();
    for(const pair of row.pairs){
      const [,cid,reason]=/^record (\d+): (\w+)$/.exec(pair);
      assert.ok(!seen.has(cid) && retained.has(cid));
      seen.add(cid);
      assert.equal(reason,retained.get(cid)[methods[index]]);
    }
  }
  await workbench.field('clear').listeners.get('click')();
  assert.equal(workbench.field('rows').children.length,0);
  assert.equal(workbench.field('receipt-text').value,'');
});
