import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { inspectDeclaredBandRows } from '../packages/data/src/retained-cell-correspondence.ts';
import { inspectPeriodicOrbitalCoverage, dispatchPeriodicOrbitalCoverageAgent }
  from '../packages/sdk/src/periodic-orbital-coverage.mjs';

function fixture(id='fixture:one') {
  const structure = { id, periodic:[true,true,true], lattice:{ vectors:[[3,0,0],[0,3,0],[0,0,3]] },
    sites:[{id:'synthetic-site',species:[{element:'Si',occupancy:1}],fractional:[0,0,0]}],
    provenance:{sources:[{originalRecord:'example:'+id}]} };
  const selection = { structure, structureSHA256:'a'.repeat(64), methodId:'method:example',
    pack:{id:'fixture',version:'v1',manifestSHA256:'b'.repeat(64)} };
  const externalCell = {structureId:id, sourceRecord:structure.provenance.sources[0].originalRecord,
    periodic:structure.periodic, lattice:{unit:'angstrom',convention:'row_vectors',vectors:structure.lattice.vectors},
    sites:[{id:'synthetic-site',element:'Si',fractional:[0,0,0]}]};
  const assignments = [{orbitalIndex:1,siteId:'synthetic-site',externalSite:1,label:'s',evidence:'artificial'}];
  const {binding}=inspectDeclaredBandRows(structure,selection,externalCell,assignments);
  const axis=[-0.5,0];
  const points=axis.flatMap(x=>axis.flatMap(y=>axis.map(z=>({fractionalReciprocal:[x,y,z],weight:0.125}))));
  const sourceEvidence={fileSHA256:'c'.repeat(64),calculationId:'synthetic-only',note:'private annotation'};
  const convention={energyUnit:'eV',energyZero:'synthetic-zero',spinRepresentation:'total-spinor-no-axis',
    wavevectorConvention:'fractional-reciprocal-3d'};
  const projection={binding,sourceEvidence,...convention,convention:'spinor-total-fractions@2',
    projectionSemantics:'exclusive-total-spinor-fractions',
    rows:points.map(({fractionalReciprocal},i)=>({k:fractionalReciprocal,band:1,energy:i,fractions:[0.25]}))};
  const sampling={...convention,methodId:selection.methodId,calculationId:sourceEvidence.calculationId,
    fileSHA256:sourceEvidence.fileSHA256,bands:[1],grid:{kind:'periodic-3d-mesh',shape:[2,2,2],points}};
  return {selection,candidates:[{candidateId:'example',projectionMethodId:selection.methodId,
    externalCell,assignments,projection,sampling}]};
}

const dispatch = (arg,signal) => dispatchPeriodicOrbitalCoverageAgent(JSON.stringify({
  method:'catalogue.periodic-orbital-coverage',protocolVersion:1,requestId:'case-1',arguments:[arg]
}),signal).then(JSON.parse);

test('binds each ordered row to the selected exact structure, including later records', async () => {
  const sample=fixture('fixture:second');
  const row=sample.candidates[0];
  const path=structuredClone(row);
  path.sampling.grid={kind:'line-path',points:path.projection.rows.map(e=>e.k)};
  sample.candidates.unshift({candidateId:'filename-only'},fixture().candidates[0],path);
  const before=structuredClone(sample);
  const result=await inspectPeriodicOrbitalCoverage(sample);
  assert.deepEqual(sample,before);
  assert.deepEqual(result.rows.map(row=>row.index),[0,1,2,3]);
  assert.deepEqual(result.rows.map(row=>row.sampledProjections.status),['withheld','withheld','review-only','review-only']);
  assert.deepEqual(result.rows.map(row=>row.weightedWindow.status),['withheld','withheld','withheld','review-only']);
  assert.deepEqual(result.rows[2].weightedWindow.reasons,['line-path-has-no-bulk-quadrature']);
  assert.equal(result.rows[3].missingPairs,0);
  assert.equal(result.rows[3].weightedWindow.status,'review-only');
  assert.equal(result.rows[3].weightedWindow.values,undefined);
  assert.equal(result.rows[3].sourceDigest,'c'.repeat(64));
  assert.notEqual(result.rows[3].candidateSHA256,result.rows[2].candidateSHA256);
  assert.equal(result.rows[3].omittedProjectionWeightPresent,true);
  for (const name of ['totalDOS','projectedDOS','realSpace','bulkMotion'])
    assert.ok(result.rows.every(row=>row[name].status==='withheld'));
  assert.equal(result.modelAdmissionCount,0);
  const response=await dispatch(sample);
  assert.deepEqual(response.value,result);
  assert.doesNotMatch(JSON.stringify(response),/private annotation|fractions|synthetic-site|fileSHA256/);
});

test('differentiates incomplete state windows from a valid normalized mesh', async () => {
  const input=fixture(), row=input.candidates[0];
  row.sampling.bands=[1,2];
  row.projection.rows[0].band=3;
  const report=(await inspectPeriodicOrbitalCoverage(input)).rows[0];
  assert.deepEqual([report.expectedPairs,report.missingPairs,report.outsidePairs],[16,9,1]);
  assert.equal(report.missingExamples.length,8);
  assert.deepEqual(report.missingExamples[0],{pointIndex:0,band:1});
  assert.deepEqual(report.undeclaredRowIndices,[0]);
  assert.deepEqual(report.weightedWindow.reasons,['missing-k-band-pairs','undeclared-k-band-pairs']);
  row.projection.rows[0].k=[-0.25,0,0];
  row.projection.rows[0].band=1;
  assert.equal((await inspectPeriodicOrbitalCoverage(input)).rows[0].outsidePairs,1);
});

test('rejects mismatched provenance, spin, reference, method, convention and stale ordering together', async () => {
  const input=fixture(), row=input.candidates[0];
  Object.assign(row.sampling,{methodId:'another',spinRepresentation:'up',wavevectorConvention:'cartesian',
    energyZero:'other',calculationId:'another',fileSHA256:'d'.repeat(64)});
  row.assignments[0].label='other';
  const verdict=(await inspectPeriodicOrbitalCoverage(input)).rows[0];
  for (const reason of ['method-mismatch','electronic-source-mismatch','energy-reference-mismatch',
    'stale-source-or-basis','spin-mismatch','reciprocal-convention-mismatch'])
    assert.ok(verdict.weightedWindow.reasons.includes(reason),reason);
  assert.equal(verdict.weightedWindow.status,'withheld');
});

test('does not repair repeated, sparse, nonpositive, misnormalized or incomplete evidence', async () => {
  for (const mutate of [r=>r.sampling.grid.points.pop(),r=>r.sampling.grid.points[0].weight=0,
    r=>r.sampling.grid.points[0].weight=0.5,r=>r.sampling.grid.points[1]=r.sampling.grid.points[0],
    r=>r.sampling.bands.push(1),r=>r.projection.rows.push(r.projection.rows[0]),
    r=>r.projectionMethodId='other',r=>r.projectionMethodId=null,
    r=>r.projection.spinRepresentation='spin-up',r=>r.projection.projectionSemantics='overlapping',
    r=>r.projection.rows[0].degeneracyGroup={id:'g',complete:true,multiplicity:2,memberIndex:1}]) {
    const input=fixture();
    mutate(input.candidates[0]);
    assert.equal((await inspectPeriodicOrbitalCoverage(input)).rows[0].weightedWindow.status,'withheld');
  }
});

test('bounds wire input, preserves cancellation and rejects stale pack identity', async () => {
  const input=fixture();
  input.selection.pack.manifestSHA256='d'.repeat(64);
  assert.ok((await dispatch(input)).value.rows[0].sampledProjections.reasons.includes('stale-source-or-basis'));
  assert.equal((await dispatch(input,AbortSignal.abort())).error.code,'CANCELLED');
  assert.equal(JSON.parse(await dispatchPeriodicOrbitalCoverageAgent('x'.repeat(1048577))).error.code,'RESOURCE_LIMIT');
  assert.equal((await dispatch({selection:input.selection,candidates:Array(33).fill(null)})).ok,false);
  assert.equal((await dispatch({...input,claim:true})).ok,false);
});

test('requires the complete degenerate subspace and treats a repeated endpoint as one sampled coordinate', async () => {
  const input=fixture(), row=input.candidates[0];
  const [first,second]=row.projection.rows;
  const member=(entry,index)=>({...entry,band:index,degeneracyGroup:{
    id:'group',complete:true,multiplicity:2,memberIndex:index
  }});
  row.sampling.grid={kind:'line-path',points:[first.k,second.k,first.k]};
  row.sampling.bands=[1,2];
  row.projection.rows=[member(first,1),member(first,2),second,{...second,band:2}];
  const item=(await inspectPeriodicOrbitalCoverage(input)).rows[0];
  assert.equal(item.declaredSampleCount,3);
  assert.equal(item.expectedPairs,4);
  assert.equal(item.sampledProjections.status,'review-only');
  assert.equal(item.completeDegenerateGroups,1);
  assert.equal(item.weightedWindow.status,'withheld');
  row.sampling.grid.weight=1;
  assert.equal((await inspectPeriodicOrbitalCoverage(input)).rows[0].sampledProjections.status,'withheld');
  delete row.sampling.grid.weight;
  row.projection.rows.pop();
  row.projection.rows.shift();
  assert.equal((await inspectPeriodicOrbitalCoverage(input)).rows[0].sampledProjections.status,'withheld');
});

test('respects result bounds and excludes unsupported conventions across the entire batch', async () => {
  const input=fixture(), original=input.candidates[0];
  input.candidates=Array.from({length:32},(_,i)=>({...structuredClone(original),candidateId:'row:'+i}));
  for (const entry of input.candidates) entry.projection.convention='spinor-draft@99';
  const result=await dispatch(input);
  assert.equal(result.ok,true);
  assert.equal(result.value.rows.length,32);
  assert.ok(result.value.rows.every(row=>row.sampledProjections.reasons.includes('unknown-projection-convention')));
  input.selection.structure.periodic[1]=false;
  assert.equal((await dispatch(input)).ok,false);
});

test('owned workbench shares one exact-selection intake across coverage, transport and subspace readers', () => {
  const view=readFileSync(new URL('../apps/web/owned-workbench/retained-plane-view.mjs',import.meta.url),'utf8');
  const html=readFileSync(new URL('../apps/web/owned-workbench/index.html',import.meta.url),'utf8');
  const chooser=readFileSync(new URL('../packages/data/src/retained-electronic-chooser.ts',import.meta.url),'utf8');
  const sdk=readFileSync(new URL('../packages/sdk/src/periodic-orbital-coverage.mjs',import.meta.url),'utf8');
  const transport=readFileSync(new URL('../packages/sdk/src/periodic-transport-review.mjs',import.meta.url),'utf8');
  const subspace=readFileSync(new URL('../packages/sdk/src/periodic-subspace-review.mjs',import.meta.url),'utf8');
  assert.match(view,/import \{ inspectPeriodicOrbitalCoverage \} from '\.\.\/\.\.\/\.\.\/packages\/sdk\/src\/periodic-orbital-coverage\.mjs'/);
  assert.match(view,/structure: selected\.structure, structureSHA256: selected\.structureSHA256,\s*methodId: retainedElectronicMethod, pack: selected\.pack/);
  assert.match(view,/activeBasis\(\) !== selected[\s\S]*host\.current\(\) !== current[\s\S]*state\.project\.revision !== revision/);
  assert.match(view,/await inspectPeriodicTransportReview/);
  assert.match(view,/await inspectPeriodicSubspaceReview/);
  assert.match(view,/kind !== el\('periodic-review-kind'\)\.value/);
  assert.match(view,/clearPeriodicCoverage\('Exact retained selection changed[\s\S]*true\)/);
  assert.match(view,/clearPeriodicCoverage\('Caller supplied bytes and report cleared\.', true\)/);
  assert.match(view,/row\.missingExamples\.map\(pair => pair\.pointIndex \+ '\/' \+ pair\.band\)/);
  assert.match(view,/line-path samples do not provide bulk quadrature/i);
  assert.match(view,/Weighted mesh coverage/);
  assert.match(view,/No energy interval was evaluated/);
  assert.match(view,/Line paths do not establish bulk integration/);
  assert.match(view,/time dynamics remain a separate withheld question/i);
  assert.match(html,/data-part="periodic-review-kind"/);
  assert.match(html,/data-part="periodic-coverage-input"/);
  assert.match(html,/data-part="cancel-periodic-coverage"/);
  assert.match(html,/data-part="clear-periodic-coverage"/);
  assert.match(chooser,/id: 'orbital-coverage'.*routeId: 'catalogue\.periodic-orbital-coverage'/);
  assert.match(chooser,/id: 'transport-review'.*routeId: 'catalogue\.periodic-transport-review'/);
  assert.match(chooser,/id: 'subspace-review'.*routeId: 'catalogue\.periodic-subspace-review'/);
  assert.doesNotMatch(sdk,/from ['"]node:/);
  assert.doesNotMatch(transport,/from ['"]node:/);
  assert.doesNotMatch(subspace,/from ['"]node:/);
});
