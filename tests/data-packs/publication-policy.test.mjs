import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import { makeSelection, orderedCounts, reducedKey, splitRecords, chemicalSystemsFor } from '../../data-pipeline/build-packs.mjs';
import { syntheticTransportProvenance, syntheticStudyInputs } from '../../data-pipeline/synthetic-study.mjs';
import { exactTargetMatches } from '../../data-pipeline/select-recipes.mjs';
const policy = JSON.parse(readFileSync(new URL('../../data-pipeline/curation-policy.json', import.meta.url), 'utf8'));
const structure = (elements, occupancy = 1) => ({ sites: Object.entries(elements).flatMap(([element, count]) => Array.from({ length: count }, () => ({ species: [{ element, occupancy }] }))) });
test('hand counts preserve full cell while reduced identity is only selection', () => {
  const counts = orderedCounts(structure({ Si: 4, O: 8 }));
  assert.deepEqual(counts, { Si: 4, O: 8 }); assert.equal(reducedKey(counts), 'O:2|Si:1');
  assert.equal(reducedKey({ Al: 4, O: 6 }), 'Al:2|O:3');
  assert.notEqual(reducedKey({ Si: 1, O: 1 }), reducedKey(counts));
});
test('chemical-system coverage is derived from every real or synthetic composition', () => {
  const systems = chemicalSystemsFor([{ elements: [{ element: 'H', amount: '1' }] }, { elements: [{ element: 'Al', amount: '2' }, { element: 'O', amount: '3' }] },
    { elements: [{ element: 'O', amount: '6' }, { element: 'Al', amount: '4' }] }]);
  assert.deepEqual(systems, ['Al-O', 'H']);
  assert.deepEqual(chemicalSystemsFor([{ elements: [{ element: 'Ti' }, { element: 'O' }, { element: 'Ca' }] }]), ['Ca-O-Ti']);
  assert.throws(() => chemicalSystemsFor([{ elements: [] }]));
});
test('mixed/partial occupancy cannot be reduced into a deterministic exact pack', () => {
  assert.throws(() => orderedCounts(structure({ Si: 1 }, 0.5)));
  assert.throws(() => orderedCounts({ sites: [{ species: [{ element: 'Si', occupancy: 0.5 }, { element: 'O', occupancy: 0.5 }] }] }));
  assert.throws(() => reducedKey({})); assert.throws(() => reducedKey({ Si: 0 }));
});
test('hand-declared transport evidence is direct; native derivation requires actual operand identities', () => {
  const base = { origin: 'synthetic_fixture', extraction: 'derived', phaseMatch: 'unresolved', inputIds: [] };
  const evidence = syntheticTransportProvenance(base);
  assert.equal(evidence.extraction, 'direct_record'); assert.equal(evidence.origin, 'synthetic_fixture');
  assert.equal(evidence.phaseMatch, 'exact'); assert.deepEqual(evidence.inputIds, []);
  assert.equal(base.extraction, 'derived'); assert.equal(base.phaseMatch, 'unresolved');
  const source = { id: 'firstparty:hand-fixture', snapshotHash: 'a'.repeat(64), license: 'MIT' };
  const linked = syntheticTransportProvenance(base, source);
  assert.deepEqual(linked.sources, [source]); source.license = 'changed';
  assert.equal(linked.sources[0].license, 'MIT');
});
test('numeric source identity ordering chooses same two across input permutations', () => {
  const records = [10, 2, 1].map(value => ({ sourceRecord: 'JVASP-' + value, structure: structure({ Si: 4, O: 8 }) }));
  for (const order of [records, [...records].reverse(), [records[1], records[0], records[2]]]) {
    const selection = makeSelection(policy); order.forEach(selection.offer);
    assert.deepEqual(selection.finish().records.map(value => value.record.sourceRecord), ['JVASP-1', 'JVASP-2']);
    const coverage = selection.finish().coverage.find(value => value.label === 'SiO2'); assert.equal(coverage.eligible, 3);
  }
});
test('oversized structures and missing chemistry are reported without invented records', () => {
  const selection = makeSelection(policy);
  selection.offer({ sourceRecord: 'JVASP-1', structure: structure({ Si: 65 }) });
  selection.offer({ sourceRecord: 'JVASP-2', structure: structure({ Xe: 1 }) });
  assert.equal(selection.finish().records.length, 0);
  assert.equal(selection.finish().coverage.filter(value => value.status === 'missing-in-curation-bounds').length, 14);
});
test('noninteger or unbounded integer composition policies fail', () => {
  for (const invalid of [{ Si: 0.5 }, { Si: Infinity }, { Si: 10001 }, { Si: true }]) assert.throws(() => reducedKey(invalid));
  assert.throws(() => makeSelection({ ...policy, maximumPerComposition: 20 }));
});
test('hand equipment totals use supported elapsed-time tariffs', () => {
  assert.deepEqual(syntheticStudyInputs.map(values => [values.equipmentCADPerSecond, values.processCAD]), [['1', '10'], ['2', '20']]);
  for (const values of syntheticStudyInputs) assert.equal(BigInt(values.equipmentCADPerSecond) * 10n, BigInt(values.processCAD));
});
test('recipe links require exact explicit stoichiometry and retain no phase authority', () => {
  const target = { formula: 'not an authority', oxygenDeficiency: false, amountVariables: [], elementVariables: [], additives: { status: 'source-labels', values: [], omitted: 0 },
    providerPhaseLookup: { id: 'mp-123', match: 'unresolved' }, composition: [{ unknownElementKeys: 0, amount: { status: 'exact-nominal', value: '1' },
      elements: [{ element: 'Al', amount: { status: 'exact-nominal', value: '4' } }, { element: 'O', amount: { status: 'exact-nominal', value: '6' } }] }] };
  assert.equal(exactTargetMatches(target, { Al: 2, O: 3 }), true); assert.equal(exactTargetMatches(target, { Al: 1, O: 1 }), false);
  for (const patch of [{ amountVariables: [{ name: 'x' }] }, { elementVariables: [{ name: 'M' }] }, { oxygenDeficiency: true },
    { additives: { status: 'source-labels', values: ['unquantified'], omitted: 0 } }, { additives: { status: 'partial', values: [], omitted: 1 } }]) assert.equal(exactTargetMatches({ ...target, ...patch }, { Al: 2, O: 3 }), false);
  assert.equal(target.providerPhaseLookup.match, 'unresolved');
});
test('shard splitting respects exact bytes and independent record count bound', () => {
  const rows = Array.from({ length: 2001 }, (_, index) => ({ id: 'row:' + index, value: index }));
  const chunks = splitRecords(rows, JSON.stringify); assert.deepEqual(chunks.map(chunk => chunk.length), [2000, 1]);
  const large = [{ id: 'a', text: 'x'.repeat(1100000) }, { id: 'b', text: 'x'.repeat(1100000) }];
  assert.deepEqual(splitRecords(large, JSON.stringify).map(chunk => chunk.length), [1, 1]);
  assert.throws(() => splitRecords([{ id: 'oversized', text: 'x'.repeat(2100000) }], JSON.stringify));
});
