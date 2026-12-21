import assert from 'node:assert/strict';
import test from 'node:test';
import { csvPresentation } from '../../packages/exports/src/csv.ts';
test('CSV quotes commas/newlines/double quotes and preserves exact negative money', () => {
  const rows = [{ note: 'a,"b"\r\nc', cost: { exact: '-35.00000000000000000000001' }, x: -2.5 }], before = JSON.stringify(rows);
  const csv = csvPresentation(rows, [{ field: 'note', label: 'Note', kind: 'text' }, { field: 'cost.exact', label: 'CAD/kg_accepted', kind: 'decimal' }, { field: 'x', label: 'X', kind: 'number' }]);
  assert.equal(csv.text, '"Note","CAD/kg_accepted","X"\r\n"a,""b""\r\nc","-35.00000000000000000000001","-2.5"\r\n');
  assert.equal(csv.manifest.neutralizedTextCells, 0); assert.equal(JSON.stringify(rows), before);
});
test('formula-like text is explicitly escaped without modifying authoritative raw JSON', () => {
  const rows = ['=1+2', '+SUM(1)', '-SUM(1)', '@SUM(1)', '\t=1', ' \r\n@SUM(1)', '＝1', '＠x'].map(text => ({ text }));
  const before = JSON.stringify(rows), csv = csvPresentation(rows, [{ field: 'text', label: '=Header', kind: 'text' }]);
  assert.equal(csv.manifest.neutralizedTextCells, 8); assert.equal(csv.manifest.neutralizedHeaders, 1);
  assert.match(csv.text, /^"\t=Header"\r\n"\t=1\+2"/); assert.equal(JSON.stringify(rows), before);
});
test('typed decimals cannot be an injection string and unknowns are not favorable zero', () => {
  assert.throws(() => csvPresentation([{ money: '-SUM(1)' }], [{ field: 'money', label: 'Money', kind: 'decimal' }]));
  const csv = csvPresentation([{ value: { status: 'unknown', reasons: ['No price'] }, absent: null }], [{ field: 'value', label: 'Value', kind: 'json' }, { field: 'absent', label: 'Absent', kind: 'number' }]);
  assert.match(csv.text, /unknown/); assert.ok(!csv.text.includes(',"0"'));
  assert.throws(() => csvPresentation([{ value: '\u0000=1' }], [{ field: 'value', label: 'Value', kind: 'text' }]));
});

test('CSV presence distinguishes missing paths, nulls and present falsy values without changing cells', () => {
  const rows = [
    { nested: { value: null }, 'nested.value': '', number: 0 },
    { nested: null, number: -0 },
    { nested: { value: null }, number: null },
    { nested: { value: 12 } },
  ];
  const csv = csvPresentation(rows, [
    { field: 'nested.value', label: 'Nested', kind: 'text' },
    { field: 'number', label: 'Number', kind: 'number' },
    { field: 'typo', label: 'Typo', kind: 'text' },
  ]);
  assert.deepEqual(csv.manifest.columnPresence, [
    { field: 'nested.value', absentPathCount: 1, explicitNullCount: 1 },
    { field: 'number', absentPathCount: 1, explicitNullCount: 1 },
    { field: 'typo', absentPathCount: 4, explicitNullCount: 0 },
  ]);
  assert.equal(csv.text, '"Nested","Number","Typo"\r\n"","0",""\r\n"","-0",""\r\n"","",""\r\n"12","",""\r\n');
  assert.ok(Object.isFrozen(csv.manifest.columnPresence));
  assert.ok(csv.manifest.columnPresence.every(Object.isFrozen));
});

test('empty CSV retains zero presence counts', () => {
  const csv = csvPresentation([], [{ field: 'missing', label: 'Missing', kind: 'text' }]);
  assert.equal(csv.text, '"Missing"\r\n');
  assert.deepEqual(csv.manifest.columnPresence, [{ field: 'missing', absentPathCount: 0, explicitNullCount: 0 }]);
});

test('overlapping JSON columns stop formatting once the output budget is exhausted', () => {
  let value = 'x'.repeat(800000);
  for (let i = 0; i < 12; i++) value = { nested: value };
  const columns = Array.from({ length: 12 }, (_, i) => ({
    field: Array(i + 1).fill('nested').join('.'), label: 'Column ' + i, kind: 'json'
  }));
  const stringify = JSON.stringify;
  let formatted = 0;
  try {
    JSON.stringify = function (...args) { formatted++; return stringify.apply(this, args); };
    assert.throws(() => csvPresentation([value], columns), /CSV exceeds/);
  } finally { JSON.stringify = stringify; }
  assert.equal(formatted, 3);
});
