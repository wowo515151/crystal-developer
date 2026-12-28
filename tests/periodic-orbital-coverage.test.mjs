import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { inspectDeclaredBandRows } from '../packages/data/src/retained-cell-correspondence.ts';
import { sha256Text } from '../packages/chains/src/sha256.ts';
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
  assert.equal(result.rows[3].integratedInterval.status,'withheld');
  assert.ok(result.rows[3].integratedInterval.reasons.includes('energy-interval-and-orbital-selection-required'));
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

test('integrates a selected orbital and site over a complete weighted mesh interval with bound provenance', async () => {
  const input=fixture(), candidate=input.candidates[0];
  candidate.interval={siteId:'synthetic-site',orbitalIndex:1,fromEV:0,toEV:2};
  const report=(await inspectPeriodicOrbitalCoverage(input)).rows[0].integratedInterval;
  assert.equal(report.status,'integrated-unverified');
  assert.deepEqual(report.energy,{unit:'eV',zero:'synthetic-zero',from:0,to:2});
  assert.deepEqual(report.integratedStatesPerCell,{total:0.25,selectedOrbital:0.0625,selectedSite:0.0625,
    allDeclaredOrbitals:0.0625,omittedProjection:0.1875,signedResidual:0});
  assert.deepEqual(report.provenance,{structureId:'fixture:one',structureSHA256:'a'.repeat(64),methodId:'method:example',
    calculationId:'synthetic-only',fileSHA256:'c'.repeat(64),candidateId:'example',candidateSHA256:report.provenance.candidateSHA256,
    pack:input.selection.pack,spinRepresentation:'total-spinor-no-axis',wavevectorConvention:'fractional-reciprocal-3d',
    grid:{shape:[2,2,2],pointCount:8,weightsNormalized:true}});
  assert.equal(report.provenance.candidateSHA256.length,64);
});

test('withholds only intervals that split a declared degenerate group at either half-open edge', async () => {
  const input=fixture(), candidate=input.candidates[0];
  candidate.sampling.bands=[1,2];
  candidate.sampling.grid.points.forEach((point,i)=>point.weight=(i+1)/36);
  const rows=[];
  candidate.projection.rows.forEach((entry,i)=>{
    for (let band=1;band<=2;band++) rows.push({...entry,band,energy:band===1?-0.0000004:0.0000004,fractions:[band===1?0.25:0.5],
      ...(i===0?{degeneracyGroup:{id:'complete-group',complete:true,multiplicity:2,memberIndex:band}}:{})});
  });
  candidate.projection.rows=rows;
  const inspect=async(fromEV,toEV)=>{
    candidate.interval={siteId:'synthetic-site',orbitalIndex:1,fromEV,toEV};
    return (await inspectPeriodicOrbitalCoverage(input)).rows[0].integratedInterval;
  };
  const reason='energy-interval-splits-declared-degenerate-subspace';
  const lowerSplit=await inspect(0,0.5);
  assert.deepEqual(lowerSplit.reasons,[reason]); // lower edge includes one member
  assert.deepEqual(lowerSplit.splitGroup,{id:'complete-group',multiplicity:2,k:[-0.5,-0.5,-0.5],
    bounds:{fromEV:0,toEV:0.5,lowerInclusive:true,upperExclusive:true},members:[
      {band:1,memberIndex:1,energyEV:-0.0000004,energyMinusLowerEV:-0.0000004,energyMinusUpperEV:-0.5000004,disposition:'excluded'},
      {band:2,memberIndex:2,energyEV:0.0000004,energyMinusLowerEV:0.0000004,energyMinusUpperEV:-0.4999996,disposition:'retained'}]});
  const upperSplit=await inspect(-0.5,0);
  assert.deepEqual(upperSplit.reasons,[reason]); // upper edge excludes one member
  assert.deepEqual(upperSplit.splitGroup.members.map(member=>[member.band,member.disposition]),[[1,'retained'],[2,'excluded']]);
  const lowerWire=structuredClone(input);
  lowerWire.candidates[0].interval={siteId:'synthetic-site',orbitalIndex:1,fromEV:0,toEV:0.5};
  assert.deepEqual((await dispatch(lowerWire)).value.rows[0].integratedInterval,lowerSplit);
  const serialized=await dispatchPeriodicOrbitalCoverageAgent(JSON.stringify({
    method:'catalogue.periodic-orbital-coverage',protocolVersion:1,requestId:'split-window',arguments:[lowerWire]
  }));
  assert.ok(new TextEncoder().encode(serialized).length<=131072,'serialized split explanation stays inside the 128 KiB wire bound');
  assert.deepEqual(JSON.parse(serialized).value.rows[0].integratedInterval,lowerSplit);
  const upperWire=structuredClone(input);
  upperWire.candidates[0].interval={siteId:'synthetic-site',orbitalIndex:1,fromEV:-0.5,toEV:0};
  assert.deepEqual((await dispatch(upperWire)).value.rows[0].integratedInterval,upperSplit);
  const full=await inspect(-0.5,0.5);
  assert.equal(full.status,'integrated-unverified');
  assert.equal(full.integratedStatesPerCell.total,2);
  assert.equal(full.integratedStatesPerCell.selectedOrbital,0.75);
  const outside=await inspect(0.5,1);
  assert.equal(outside.status,'integrated-unverified');
  assert.equal(outside.integratedStatesPerCell.total,0);
  assert.equal(outside.integratedStatesPerCell.selectedOrbital,0);
  const response=await dispatch(input);
  assert.deepEqual(response.value.rows[0].integratedInterval,outside);
});

test('withholds orbital weight when a declared degenerate subspace supplies fewer members than its multiplicity', async () => {
  const input=fixture(), candidate=input.candidates[0];
  candidate.interval={siteId:'synthetic-site',orbitalIndex:1,fromEV:-1,toEV:10};
  candidate.sampling.bands=[1,2];
  candidate.projection.rows=candidate.projection.rows.flatMap(entry=>[
    {...entry,band:1,...(entry.k[0]===-0.5 && entry.k[1]===-0.5 && entry.k[2]===-0.5
      ? {degeneracyGroup:{id:'partial-at-gamma',complete:true,multiplicity:2,memberIndex:1}} : {})},
    {...entry,band:2}
  ]);

  const report=(await inspectPeriodicOrbitalCoverage(input)).rows[0];
  assert.ok(report.sampledProjections.reasons.includes('incomplete-declared-degenerate-subspace'));
  assert.equal(report.weightedWindow.status,'withheld');
  assert.equal(report.integratedInterval.status,'withheld');
  assert.ok(report.integratedInterval.reasons.includes('incomplete-declared-degenerate-subspace'));
  assert.equal(report.integratedInterval.integratedStatesPerCell,undefined);
});

test('snapshots selected source and interval before asynchronous fingerprinting', async () => {
  const input=fixture(), candidate=input.candidates[0];
  candidate.interval={siteId:'synthetic-site',orbitalIndex:1,fromEV:0,toEV:2};
  const expectedCandidateSHA256=await sha256Text(JSON.stringify(candidate));
  const pending=inspectPeriodicOrbitalCoverage(input);
  candidate.interval.toEV=7;
  candidate.projection.sourceEvidence.calculationId='mutated-after-call';
  input.selection.structureSHA256='d'.repeat(64);
  input.selection.methodId='mutated-method';
  const report=(await pending).rows[0].integratedInterval;
  assert.equal(report.energy.to,2);
  assert.equal(report.provenance.calculationId,'synthetic-only');
  assert.equal(report.provenance.structureSHA256,'a'.repeat(64));
  assert.equal(report.provenance.methodId,'method:example');
  assert.equal(report.provenance.candidateSHA256,expectedCandidateSHA256);
});

test('withholds interval integration for paths, partial k-band data and unbound orbital choices', async () => {
  const input=fixture(), candidate=input.candidates[0];
  candidate.interval={siteId:'synthetic-site',orbitalIndex:1,fromEV:0,toEV:2};
  candidate.sampling.grid={kind:'line-path',points:candidate.projection.rows.map(row=>row.k)};
  assert.ok((await inspectPeriodicOrbitalCoverage(input)).rows[0].integratedInterval.reasons.includes('line-path-has-no-bulk-quadrature'));
  candidate.sampling.grid=fixture().candidates[0].sampling.grid;
  candidate.projection.rows.pop();
  assert.ok((await inspectPeriodicOrbitalCoverage(input)).rows[0].integratedInterval.reasons.includes('missing-k-band-pairs'));
  candidate.projection.rows=fixture().candidates[0].projection.rows;
  candidate.interval.orbitalIndex=2;
  assert.ok((await inspectPeriodicOrbitalCoverage(input)).rows[0].integratedInterval.reasons.includes('selected-site-orbital-not-in-bound-basis'));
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
  assert.match(view,/mountPeriodicTransportReviewControls\(root, host, activeBasis, inspectPeriodicCoverage\)/);
  assert.match(view,/const report = await inspectReview\(transportInput, controller\.signal\)/);
  assert.match(view,/activeBasis\(\) !== selected/);
  assert.match(view,/await inspectPeriodicSubspaceReview/);
  assert.match(view,/kind !== el\('periodic-review-kind'\)\.value/);
  assert.match(view,/clearPeriodicCoverage\('Exact retained selection changed[\s\S]*true\)/);
  assert.match(view,/clear\('Caller supplied bytes and report cleared\.', true\)/);
  assert.match(view,/row\.missingExamples\.map\(pair => pair\.pointIndex \+ '\/' \+ pair\.band\)/);
  assert.match(view,/interval\.splitGroup/);
  assert.match(view,/Corrective choice: revise the interval explicitly/);
  assert.match(view,/energyMinusLowerEV/);
  assert.match(view,/const maxBytes = kind === 'transport' \? 2097152 : kind === 'subspace' \? 524288 : 1048576/);
  assert.match(view,/line-path samples do not provide bulk quadrature/i);
  assert.match(view,/Weighted mesh coverage/);
  assert.match(view,/Weighted states per cell/);
  const formatter=readFileSync(new URL('../apps/web/owned-workbench/periodic-transport-report.mjs',import.meta.url),'utf8');
  assert.match(formatter,/Line paths do not establish bulk integration/);
  assert.match(formatter,/time dynamics remain a separate withheld question/i);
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

test('transport workbench forwards optional numericalReview and renders each result and provenance boundary',()=>{
  const view=readFileSync(new URL('../apps/web/owned-workbench/retained-plane-view.mjs',import.meta.url),'utf8');
  const html=readFileSync(new URL('../apps/web/owned-workbench/index.html',import.meta.url),'utf8');
  assert.match(view,/\['reports,selected','numericalReview,reports,selected'\]/);
  assert.match(view,/if \(Object\.hasOwn\(supplied, 'numericalReview'\)\) transportInput\.numericalReview = supplied\.numericalReview/);
  assert.match(view,/inspectReview\(transportInput, controller\.signal\)/);
  assert.match(view,/textContent = formatPeriodicTransport\(report\)/);
  assert.match(view,/if \(token === generation && !controller\.signal\.aborted\)/);
  assert.match(view,/periodic-review-kind'\)\.value === 'transport' \? inspect\(\) : inspectOther\(\)/);
  const formatter=readFileSync(new URL('../apps/web/owned-workbench/periodic-transport-report.mjs',import.meta.url),'utf8');
  assert.match(formatter,/Numerical convergence eligibility:/);
  assert.match(formatter,/Numerical failure reason:/);
  assert.match(formatter,/refinementChecks/);
  assert.match(formatter,/Held-out absolute error/);
  assert.match(formatter,/input file SHA-256/);
  assert.match(formatter,/temporal independence verified:/);
  assert.match(html,/may add &quot;numericalReview&quot;|may add "numericalReview"/);
  assert.match(html,/periodic-coverage-report" aria-label="Periodic orbital coverage report"/);
});
