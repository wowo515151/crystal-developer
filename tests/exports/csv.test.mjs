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
