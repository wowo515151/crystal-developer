import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inspectDeclaredBandRows } from '../packages/data/src/retained-cell-correspondence.ts';
import { inspectPeriodicSubspaceReview, dispatchPeriodicSubspaceReviewAgent }
  from '../packages/sdk/src/periodic-subspace-review.mjs';

function fixture(id='fixture:one') {
  const structure = { id, periodic:[true,true,true], lattice:{ vectors:[[3,0,0],[0,3,0],[0,0,3]] },
    sites:[{id:'synthetic-site',species:[{element:'Si',occupancy:1}],fractional:[0,0,0]}],
    provenance:{sources:[{originalRecord:'example:'+id}]} };
  const selection = { structure, structureSHA256:'a'.repeat(64), methodId:'method:example',
    pack:{id:'fixture',version:'v1',manifestSHA256:'b'.repeat(64)} };
  const externalCell = {structureId:id, sourceRecord:structure.provenance.sources[0].originalRecord,
    periodic:structure.periodic, lattice:{unit:'angstrom',convention:'row_vectors',vectors:structure.lattice.vectors},
    sites:[{id:'synthetic-site',element:'Si',fractional:[0,0,0]}]};
  Object.assign(selection,{phaseId:'synthetic-phase',basisSHA256:'1'.repeat(64),
    frameSHA256:'2'.repeat(64),subspaceEvidenceSHA256:'3'.repeat(64),k:[0,-0.25,0],energyZero:'artificial-zero',multiplicity:2});
  const assignments=[1,2].map((orbitalIndex,i)=>({orbitalIndex,siteId:'synthetic-site',externalSite:1,
    label:['s','p'][i],evidence:'private site claim'}));
  const {binding}=inspectDeclaredBandRows(structure,selection,externalCell,assignments);
  const records=[[[0.75,0],[0,0.5]],[[0.375,0.25],[0.375,0.25]]].map((matrix,i)=>{
    const fileSHA256=(i ? 'd':'c').repeat(64), calculationId='mock:'+i,groupId='local:'+i;
    const evidence={calculationId,fileSHA256,groupId,methodId:selection.methodId,phaseId:selection.phaseId,
      basisSHA256:selection.basisSHA256,frameSHA256:selection.frameSHA256,
      subspaceEvidenceSHA256:selection.subspaceEvidenceSHA256};
    const projection={binding,sourceEvidence:{fileSHA256,calculationId,note:'private source note'},
      energyUnit:'eV',energyZero:selection.energyZero,spinRepresentation:'total-spinor-no-axis',
      wavevectorConvention:'fractional-reciprocal-3d',convention:'spinor-total-fractions@2',
      projectionSemantics:'exclusive-total-spinor-fractions',rows:matrix.map((fractions,j)=>({
        k:[...selection.k],band:i ? 8+j : 1+j,energy:0.5,fractions,
        degeneracyGroup:{id:groupId,memberIndex:j+1,multiplicity:2,complete:true}
      }))};
    return structuredClone({externalCell,assignments,projection,evidence});
  });
  return {selection,records};
}

function bind(input,idx) {
  const {externalCell,assignments,projection}=input.records[idx];
  projection.binding=inspectDeclaredBandRows(input.selection.structure,input.selection,externalCell,assignments).binding;
}
const review=inspectPeriodicSubspaceReview;
const wire=(input,signal)=>dispatchPeriodicSubspaceReviewAgent(JSON.stringify({protocolVersion:1,
  requestId:'synthetic',method:'catalogue.periodic-subspace-review',arguments:[input]}),signal).then(JSON.parse);

test('different local band numbers, member order and redistribution preserve the supplied group sums',async()=>{
  const input=fixture();
  const before=structuredClone(input);
  const out=await review(input);
  assert.deepEqual(input,before);
  assert.equal(out.status,'review-only');
  assert.deepEqual(out.comparison.orbitals.map(row=>[row.siteId,row.orbitalIndex,row.left,row.right,row.rightMinusLeft]),
    [['synthetic-site',1,0.75,0.75,0],['synthetic-site',2,0.5,0.5,0]]);
  assert.equal(out.comparison.included.left,1.25);
  assert.equal(out.comparison.omitted.left,0.75);
  assert.equal(out.perBandMatching,false);
  assert.equal(out.physicalQualification,false);
  assert.equal(out.modelAdmissionCount,0);
  const response=await wire(input);
  assert.deepEqual(response.value,out);
  assert.doesNotMatch(JSON.stringify(response),/private site claim|private source note|memberIndex|memberBands|eigenvector/);
  input.records[0].projection.rows.reverse();
  assert.deepEqual((await review(input)).comparison,out.comparison);
  input.records[1].projection.rows[0].fractions=[0.125,0.125];
  const changed=(await review(input)).comparison;
  assert.equal(changed.omitted.rightMinusLeft,0.375);
  assert.equal(changed.orbitals[0].rightMinusLeft,-0.25);
});

test('withholds all differences for partial, duplicate, ambiguous or falsely split groups',async()=>{
  for(const change of [rows=>rows.pop(),rows=>delete rows[1].degeneracyGroup,rows=>rows[0].degeneracyGroup.complete=false,
    rows=>rows[1].degeneracyGroup.memberIndex=1,rows=>rows[1].degeneracyGroup.id='other',
    rows=>rows[1].energy+=0.002,rows=>rows[1].band=rows[0].band,
    rows=>rows[1].k=[0,0,0],rows=>rows.push({k:rows[0].k,energy:0.5,band:44,fractions:[0,0]})]) {
    const x=fixture();
    change(x.records[1].projection.rows);
    const out=await review(x);
    assert.equal(out.comparison,null);
    assert.equal(out.rows.length,2);
    assert.equal(out.rows[0].reasons.length,0);
    assert.ok(out.rows[1].reasons.length);
  }
});

test('changes in addition order cannot create a difference between equal supplied windows',async()=>{
  const x=fixture();
  x.selection.multiplicity=3;
  for (const {projection} of x.records) {
    projection.rows.push(structuredClone(projection.rows[0]));
    projection.rows.forEach((row,i)=>{
      row.degeneracyGroup.multiplicity=3;
      row.degeneracyGroup.memberIndex=i+1;
      row.band=i+11;
      row.fractions=[[0.3,0],[0.2,0],[0.1,0]][i];
    });
  }
  x.records[1].projection.rows.reverse();
  const result=await review(x);
  assert.equal(result.comparison.orbitals[0].rightMinusLeft,0);
  assert.equal(result.comparison.omitted.rightMinusLeft,0);
});

test('checks the full energy span regardless of which member was supplied first',async()=>{
  const input=fixture();
  input.selection.multiplicity=3;
  for(const r of input.records) {
    const states=r.projection.rows;
    states.push(structuredClone(states[0]));
    states[2].band=20;
    states.forEach((s,i)=>{
      s.degeneracyGroup.multiplicity=3;
      s.degeneracyGroup.memberIndex=i+1;
      s.energy=0.5+[0,-8e-7,8e-7][i];
    });
  }
  assert.ok((await review(input)).reasons.includes('group-energy-span-too-wide'));
  input.records.forEach(r=>r.projection.rows.reverse());
  assert.equal((await review(input)).comparison,null);
  const shifted=fixture();
  shifted.records[1].projection.rows.forEach(r=>r.energy=0.501);
  assert.ok((await review(shifted)).reasons.includes('incompatible-energy-windows'));
});

test('blocks order changes even after local rebinding and rejects site or cell disagreement',async()=>{
  const input=fixture();
  input.records[1].assignments.reverse();
  assert.ok((await review(input)).reasons.includes('stale-cell-or-orbital-order'));
  bind(input,1);
  assert.ok((await review(input)).reasons.includes('ordered-cell-or-site-basis-mismatch'));
  for(const change of [a=>a.externalCell.sites[0].element='Ti',a=>a.assignments[0].siteId='other',
    a=>a.externalCell.sourceRecord='other',a=>a.externalCell.lattice.vectors[0][0]=4]) {
      const sample=fixture();
      change(sample.records[1]);
      assert.equal((await review(sample)).comparison,null);
  }
});

test('requires all source, spin, basis, frame, convention and reference declarations',async()=>{
  for (const change of [r=>r.evidence.basisSHA256='e'.repeat(64),r=>r.evidence.frameSHA256='e'.repeat(64),
    r=>r.evidence.subspaceEvidenceSHA256='e'.repeat(64),r=>r.evidence.methodId='other',r=>r.evidence.phaseId='other',
    r=>r.evidence.fileSHA256='e'.repeat(64),r=>r.evidence.groupId='other',
    r=>r.projection.spinRepresentation='spin-up',r=>r.projection.projectionSemantics='overlapping',
    r=>r.projection.convention='legacy',r=>r.projection.energyUnit='meV',r=>r.projection.energyZero='another',
    r=>r.projection.wavevectorConvention='cartesian',r=>r.projection.rows.forEach(s=>s.k=[0,0,0]),
    r=>r.projection.rows[0].fractions=[0.75,0.5]]) {
      const input=fixture();
      change(input.records[1]);
      assert.equal((await review(input)).status,'withheld');
  }
});

test('holds source reuse, malformed envelopes, stale inputs and cancelled requests',async()=>{
  const x=fixture();
  x.records[1]=structuredClone(x.records[0]);
  assert.deepEqual((await review(x)).reasons,['repeated-calculation','repeated-electronic-file']);
  x.selection.pack.version='newer';
  assert.equal((await wire(x)).value.comparison,null);
  assert.equal((await wire(x,AbortSignal.abort())).error.code,'CANCELLED');
  assert.equal((await wire({...x,records:[null]})).ok,false);
  assert.equal((await wire({...x,records:[null,{}]})).value.status,'withheld');
  assert.equal(JSON.parse(await dispatchPeriodicSubspaceReviewAgent(' '.repeat(524289))).error.code,'RESOURCE_LIMIT');
});
