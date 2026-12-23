// Source and presentation contract only. No equation-of-state evaluation.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { describeMgoProductApplicability, renderMgoProductContext } from '../packages/chains/src/mgo-product-applicability.mjs';

const read = path => readFileSync(path, 'utf8');
const reference = JSON.parse(read('packages/ceramics/data/mgo-li-2006-independent.json'));
assert.equal(reference.source.doi, '10.1029/2005JB004251');
assert.equal(reference.rows.length, 7);
assert.equal(reference.excluded.count, 10);
const context = describeMgoProductApplicability();
assert.equal(context.status, 'not-established');
assert.deepEqual(context.conditions.map(c => c.status), ['nominal-match', 'unmatched', 'unmatched', 'unmatched', 'unmatched']);
for (const key of ['productDensity', 'acceptedYield', 'productCost']) assert.equal(context[key], 'unavailable');

// A minimal authored DOM stand-in checks rendering of all rows. Values and
// statuses below are synthetic display markers, not computed model results.
const doc = { createElement(tag) { return { tag, ownerDocument: doc, children: [], textContent: '',
  append(node) { this.children.push(node); } }; } };
const target = doc.createElement('div');
renderMgoProductContext(target, { modelSource: { doi: '10.1029/2000JB900318' }, modelSHA256: 'fixture',
  sourceDOI: reference.source.doi, productApplicability: context,
  rows: reference.rows.map(row => ({ ...row, predictedKgM3: 'synthetic', screen: 'synthetic' })),
  accounting: { succeeded: 2, failed: 5, excluded: 10, attempted: 17 } });
const table = target.children.find(n => n.tag === 'table');
assert.equal(table.children.length, 8);
assert.ok(target.children.some(n => n.textContent.includes('2 pass · 5 fail · 10 excluded by fixed table selection · 17 total')));
assert.match(read('packages/chains/src/mgo-independent-reference.ts'), /describeMgoProductApplicability\(\)/);
assert.match(read('apps/web/owned-workbench/mgo-independent-view.mjs'), /renderMgoProductContext\(el\('context'\), result\)/);
assert.match(read('apps/web/owned-workbench/index.html'), /periclase density screen<\/a> as an accepted product quantity or cost basis/);
console.log('MGO_PRODUCT_CONTEXT_SOURCE_CHECK_PASSED');
