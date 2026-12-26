import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { screenPdwfMetadata } from '../scripts/pdwf-metadata-screen.mjs';

const reference = Object.freeze({
  phase: 'bulk-diamond',
  formula: 'Si2',
  siteCount:2,
  periodicity:[true,true,true],
  minimumBands: 40,
  cell: {
    periodicity: [true, true, true],
    latticeVectorsAngstrom: [[5.4,0,0],[0,5.4,0],[0,0,5.4]],
    sites: [{ id:'si-a', element:'Si', fractional:[0,0,0] },
      { id:'si-b', element:'Si', fractional:[0.25,0.25,0.25] }]
  },
  projection: { method:'Wannier90', assignments:[
    { siteId:'si-a', orbitals:['Si:s','Si:p'] },
    { siteId:'si-b', orbitals:['Si:s','Si:p'] }
  ] }
});
const candidate = (id, change = {}) => ({
  id, workflow:'paper/wannier/test/analytic', phase:'bulk-diamond', formula:'Si2', siteCount:2,
  cell: {
    periodicity: [true, true, true],
    latticeVectorsAngstrom: [[5.4,0,0],[0,5.4,0],[0,0,5.4]],
    sites: [{ id:'external-si-1', element:'Si', fractional:[1,1,1] },
      { id:'external-si-2', element:'Si', fractional:[0.25,0.25,0.25] }]
  },
  projection: { method:'Wannier90', assignments:[
    { siteId:'external-si-1', orbitals:['Si:s','Si:p'] },
    { siteId:'external-si-2', orbitals:['Si:s','Si:p'] }
  ] },
  bandCount:40, ...change
});
const run = (...candidates) => screenPdwfMetadata({ reference, candidates });

test('an inconsistent reference and malformed labels cannot masquerade as scientific exclusions', () => {
  const incorrect = { ...reference, siteCount: 3 };
  assert.throws(() => screenPdwfMetadata({ reference: incorrect, candidates: [] }), /reference cell/);
  assert.throws(() => screenPdwfMetadata({ reference: incorrect, candidates: [candidate('same-error', {siteCount: 3})] }),
    /reference cell/);
  for (const change of [{phase: false}, {phase: ' '}, {formula: ['Si2']}, {formula: 'Si2\n'}])
    assert.throws(() => run(candidate('invalid', change)), {code: 'VALIDATION_FAILED'});
  const unknown = run(candidate('unavailable', {phase: null, formula: null})).rows[0];
  assert.equal(unknown.disposition, 'unresolved');
  assert.equal(unknown.checks.phase.state, 'unknown');
  assert.equal(unknown.checks.formula.state, 'unknown');
});

test('matches direct Si site, cell, Wannier projection, band and phase controls', () => {
  const report = run(candidate('analytic-40'));
  assert.equal(report.schema, 'pdwf-candidate-metadata-screen@1');
  assert.deepEqual(report.rows[0].checks, {
    phase:{state:'matched',reasons:[]}, formula:{state:'matched',reasons:[]},
    siteCount:{state:'matched',reasons:[]}, cell:{state:'matched',reasons:[]},
    projection:{state:'matched',reasons:[]}, bandCount:{state:'matched',reasons:[]}
  });
  assert.equal(report.rows[0].disposition, 'candidate-for-independent-reference-review');
  assert.equal(report.rows[0].modelAdmissionCount, 0);
  assert.equal(report.rows[0].physicalValidationCount, 0);
});

test('compares reduced formula identity against explicit cell species and multiplicity', () => {
  const reduced = run(candidate('reduced-silicon', { formula:'Si' })).rows[0];
  assert.equal(reduced.checks.formula.state, 'matched');

  const wrongLabel = run(candidate('wrong-stoichiometry', { formula:'SiO2' })).rows[0];
  assert.equal(wrongLabel.checks.formula.state, 'mismatch');
  assert.match(wrongLabel.checks.formula.reasons[0], /Candidate formula disagrees/u);

  const wrongCell = run(candidate('wrong-cell-species', {
    formula:'Si2',
    cell:{periodicity:[true,true,true],latticeVectorsAngstrom:[[5.4,0,0],[0,5.4,0],[0,0,5.4]],
      sites:[{id:'external-si-1',element:'Si',fractional:[0,0,0]},
        {id:'external-si-2',element:'O',fractional:[0.25,0.25,0.25]}]}
  })).rows[0];
  assert.equal(wrongCell.checks.formula.state, 'mismatch');

  const unsupported = run(candidate('unsupported-notation', { formula:'Si(1)' })).rows[0];
  assert.equal(unsupported.checks.formula.state, 'unknown');
  assert.equal(unsupported.disposition, 'unresolved');
});

test('excludes a same-composition graphene cell and keeps missing source metadata unresolved', () => {
  const report = run(
    candidate('graphene', { phase:'graphene', formula:'C2', workflow:'paper/wannier/test/scdm',
      cell:{periodicity:[true,true,false],latticeVectorsAngstrom:[[2.46,0,0],[-1.23,2.13,0],[0,0,20]],
        sites:[{id:'c-a',element:'C',fractional:[0,0,0]},{id:'c-b',element:'C',fractional:[1/3,2/3,0]}]},
      siteCount:2, projection:null, bandCount:20 }),
    candidate('silicon-unlisted-cell', { cell:null, projection:null, bandCount:null })
  );
  assert.equal(report.rows[0].disposition, 'exclude');
  assert.equal(report.rows[0].checks.phase.state, 'mismatch');
  assert.equal(report.rows[0].checks.cell.state, 'mismatch');
  assert.equal(report.rows[1].disposition, 'unresolved');
  assert.equal(report.rows[1].checks.cell.state, 'unknown');
  assert.equal(report.rows[1].checks.projection.state, 'unknown');
  assert.equal(report.rows[1].checks.bandCount.state, 'unknown');
});

test('reports incompatible basis, orbitals and band floor directly', () => {
  const row = run(candidate('incompatible', {
    cell:{periodicity:[true,true,true],latticeVectorsAngstrom:[[5.5,0,0],[0,5.4,0],[0,0,5.4]],
      sites:[{id:'x',element:'Si',fractional:[0,0,0]},{id:'y',element:'Si',fractional:[0.25,0.25,0.25]}]},
    bandCount:20
  })).rows[0];
  assert.equal(row.checks.cell.state, 'mismatch');
  assert.equal(row.checks.projection.state, 'mismatch');
  assert.equal(row.checks.bandCount.state, 'mismatch');
  assert.equal(row.disposition, 'exclude');
});

test('rejects identical but singular candidate cells through the project lattice contract', () => {
  const row = run(candidate('flat-cell', {
    cell:{periodicity:[true,true,true],latticeVectorsAngstrom:[[5.4,0,0],[0,5.4,0],[0,0,0]],
      sites:[{id:'external-si-1',element:'Si',fractional:[0,0,0]},
        {id:'external-si-2',element:'Si',fractional:[0.25,0.25,0.25]}]}
  })).rows[0];
  assert.equal(row.checks.cell.state, 'mismatch');
  assert.ok(row.checks.cell.reasons.some(reason => reason.includes('lattice validity contract')));
  assert.equal(row.disposition, 'exclude');
});

test('does not match a singular reference cell to itself or a slab against bulk periodicity', () => {
  const singular={periodicity:[true,true,true],latticeVectorsAngstrom:[[5.4,0,0],[0,5.4,0],[0,0,0]],
    sites:[{id:'r-a',element:'Si',fractional:[0,0,0]},{id:'r-b',element:'Si',fractional:[0.25,0.25,0.25]}]};
  const self=screenPdwfMetadata({reference:{...reference,cell:singular,projection:{method:'Wannier90',
    assignments:[{siteId:'r-a',orbitals:['Si:s','Si:p']},{siteId:'r-b',orbitals:['Si:s','Si:p']}]}},candidates:[candidate('same-singular',{
    cell:{...singular,sites:[{...singular.sites[0],id:'external-si-1'},{...singular.sites[1],id:'external-si-2'}]}})]});
  assert.equal(self.rows[0].checks.cell.state,'mismatch');
  const slab=run(candidate('slab',{cell:{periodicity:[true,true,false],
    latticeVectorsAngstrom:[[5.4,0,0],[0,5.4,0],[0,0,20]],
    sites:[{id:'external-si-1',element:'Si',fractional:[0,0,0]},
      {id:'external-si-2',element:'Si',fractional:[0.25,0.25,0.25]}]}})).rows[0];
  assert.equal(slab.checks.cell.state,'mismatch');
  assert.ok(slab.checks.cell.reasons.some(reason=>reason.includes('periodicity')));
});

test('rejects duplicate identities, unbounded data and undeclared input', () => {
  assert.throws(() => run(candidate('same'), candidate('same')), { code:'VALIDATION_FAILED' });
  assert.throws(() => screenPdwfMetadata({ reference, candidates:[candidate('x',{siteCount:NaN})] }),
    { code:'SERIALIZATION_INVALID' });
  assert.throws(() => screenPdwfMetadata({ reference, candidates:[], execute:true }), { code:'VALIDATION_FAILED' });
});

test('preserves indexed silicon candidates when exact baseline geometry and orbitals are unavailable', () => {
  const report = screenPdwfMetadata({ reference: {
    phase:'bulk-diamond', formula:'Si2', siteCount:2, periodicity:[true,true,true],
    minimumBands:40, cell:null, projection:null
  }, candidates:[candidate('silicon-40',{cell:null,projection:null})] });
  assert.equal(report.rows[0].checks.phase.state, 'matched');
  assert.equal(report.rows[0].checks.formula.state, 'matched');
  assert.equal(report.rows[0].checks.siteCount.state, 'matched');
  assert.equal(report.rows[0].checks.cell.state, 'unknown');
  assert.equal(report.rows[0].checks.projection.state, 'unknown');
  assert.equal(report.rows[0].checks.bandCount.state, 'matched');
  assert.equal(report.rows[0].disposition, 'unresolved');
});

test('full retained site IDs bind in both cells and assignments without truncation', () => {
  const r = structuredClone(reference), c = candidate('long-ids');
  const prefix = 'jarvis:v11:' + 'a'.repeat(64) + ':JVASP-1002:site:';
  for (const [i, site] of r.cell.sites.entries()) {
    site.id = r.projection.assignments[i].siteId = prefix + i;
    c.cell.sites[i].id = c.projection.assignments[i].siteId = 'b'.repeat(159) + i;
  }
  const inspect = () => screenPdwfMetadata({ reference: r, candidates: [c] });
  const row = inspect().rows[0];
  assert.equal(row.checks.cell.state, 'matched');
  assert.equal(row.checks.projection.state, 'matched');
  c.cell.sites[0].id += 'x';
  assert.throws(inspect, { code: 'VALIDATION_FAILED' });
  c.cell = { periodicity: [true, true, true] };
  assert.throws(inspect, { code: 'VALIDATION_FAILED' });
});

test('retained native cells preserve every site ID and exclude three same-formula substitutions', () => {
  const raw = readFileSync(new URL('../apps/web/public/data-packs/packs/real_v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955/structures/structures_000_bb9b5e88b383c3fc.json', import.meta.url));
  assert.equal(createHash('sha256').update(raw).digest('hex'), 'bb9b5e88b383c3fc3dbf77713ec12a29ada764d2484dc906c855097cb81c1dd1');
  const cells = new Map(JSON.parse(raw).map(row => {
    const id = row.id.split(':').at(-2);
    const sites = row.sites.map(site => {
      assert.equal(site.species.length, 1);
      assert.equal(site.species[0].occupancy, 1);
      return { id: site.id, fractional: site.fractional, element: site.species[0].element };
    });
    return [id, { id, workflow: 'retained-cell-comparison', phase: null, bandCount: null, projection: null,
      siteCount: sites.length, formula: sites.map(s => s.element).join(''),
      cell: { periodicity: row.periodic, latticeVectorsAngstrom: row.lattice.vectors, sites } }];
  }));
  assert.equal(cells.size, 28);
  const compare = (source, other) => screenPdwfMetadata({
    reference: { phase: source.id, minimumBands: 1, projection: null,
      formula: source.formula, siteCount: source.siteCount, periodicity: source.cell.periodicity, cell: source.cell },
    candidates: [other]
  }).rows[0];
  for (const source of cells.values()) {
    const same = compare(source, source);
    assert.equal(same.checks.cell.state, 'matched');
    assert.equal(same.disposition, 'unresolved');
    assert.equal(same.modelAdmissionCount, 0);
  }
  for (const [id, alias] of [[1002, 7577], [48, 91], [5, 104]]) {
    const result = compare(cells.get('JVASP-' + id), cells.get('JVASP-' + alias));
    assert.equal(result.checks.formula.state, 'matched');
    if (id === 5) assert.equal(result.checks.siteCount.state, 'matched');
    assert.equal(result.checks.cell.state, 'mismatch');
    assert.equal(result.disposition, 'exclude');
  }
});
