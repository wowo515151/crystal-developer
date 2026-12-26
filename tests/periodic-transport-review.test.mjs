import assert from 'node:assert/strict';
import { test } from 'node:test';
import { inspectPeriodicTransportReview, dispatchPeriodicTransportReviewAgent }
  from '../packages/sdk/src/periodic-transport-review.mjs';

function fixture(sizes=[2,3,4], shift=0) {
  const selected={ structureId:'synthetic:cell', structureSHA256:'a'.repeat(64), phaseId:'synthetic-cubic',
    sourceRecord:'caller:one', electronicSourceSHA256:'b'.repeat(64),referenceId:'sample',
    siteMappingId:'original',calculationMethodId:'test:crta',spinRepresentation:'collinear-up-down',
    basisSHA256:'c'.repeat(64),component:'xy',tensorFrame:'crystal-cartesian',energyReferenceId:'fixture-zero',
    relaxationModelId:'test:constant',meshFamily:shift ? 'half-step' : 'gamma-centred' };
  const reports=sizes.map((n,i)=>{
    const axes=Array.from({length:n},(_,j)=>(j+shift)/n).map(x=>x>=0.5?x-1:x);
    const points=axes.flatMap(x=>axes.flatMap(y=>axes.map(z=>({fractionalReciprocal:[x,y,z],weight:1/(n*n*n)}))));
    return {reportId:'request:'+i,fileSHA256:String(i+1).repeat(64),binding:{...selected},declaration:{
      structureId:selected.structureId,referenceId:selected.referenceId,siteMappingId:selected.siteMappingId,
      calculationMethodId:selected.calculationMethodId,spinCount:2,tensorFrame:selected.tensorFrame,
      carrierType:'n-type',carrierCondition:{kind:'carrier-density',value:1e18,unit:'cm^-3'},
      volume:{value:125,unit:'angstrom^3'},temperatureK:300,timeConvention:'constant-relaxation-time',
      units:{seebeck:'V/K',conductivity:{basis:'conductivity-over-tau',unit:'S/(m*s)',relaxationTime:'factored-out'}},
      grid:{kind:'periodic-3d-mesh',shape:[n,n,n],points}
    }};
  });
  return {selected,reports};
}
const dispatch=(input,signal)=>dispatchPeriodicTransportReviewAgent(JSON.stringify({
  requestId:'test',method:'catalogue.periodic-transport-review',protocolVersion:1,arguments:[input]
}),signal).then(JSON.parse);

test('retains input order, exact frame and declared carrier setting without inferring transport',async()=>{
  for (const shift of [0,0.5]) {
    const input=fixture([2,3,4],shift), before=structuredClone(input);
    const value=await inspectPeriodicTransportReview(input);
    assert.equal(value.status,'metadata-comparable');
    assert.deepEqual(value.pairs.map(p=>[p.from,p.to]),[[0,1],[1,2]]);
    assert.deepEqual(value.rows.map(r=>r.pointCount),[8,27,64]);
    assert.equal(value.selected.component,'xy');
    assert.equal(value.comparableConditions.carrierCondition.value,1e18);
    assert.equal(value.convergenceEvaluated,false);
    assert.equal(value.modelAdmissionCount,0);
    assert.deepEqual(value.reviewableDeclarations,['Seebeck','conductivity-over-tau']);
    assert.deepEqual((await dispatch(input)).value,value);
    assert.doesNotMatch(JSON.stringify(value),/fractionalReciprocal|grid.points|"weight"/);
    assert.deepEqual(input,before);
  }
});

test('one incomplete or path-only record breaks both adjacent pairs without skipping over it',async()=>{
  const input=fixture();
  input.reports[1].declaration.grid={kind:'line-path',points:[[0,0,0],[-0.5,0,0]]};
  const result=await inspectPeriodicTransportReview(input);
  assert.equal(result.rows.length,3);
  assert.equal(result.pairs.length,2);
  assert.ok(result.pairs.every(p=>p.reasons.includes('line-path-excludes-bulk-integration')));
  assert.equal(result.comparableConditions,null);
  assert.equal((await inspectPeriodicTransportReview(fixture([2]))).status,'second-mesh-required');
  assert.equal((await inspectPeriodicTransportReview(fixture([4,2]))).status,'withheld');
});

test('withholds same-labelled studies that drift together away from the selected reference',async()=>{
  for (const field of Object.keys(fixture().selected)) {
    const input=fixture();
    for (const r of input.reports) r.binding[field]='changed';
    const result=await inspectPeriodicTransportReview(input);
    assert.ok(result.rows.every(r=>r.reasons.includes(field+'-mismatch')),field);
    assert.deepEqual(result.reviewableDeclarations,[]);
  }
  const input=fixture();
  delete input.reports[1].binding.basisSHA256;
  assert.equal((await inspectPeriodicTransportReview(input)).status,'withheld');
  delete input.selected.component;
  await assert.rejects(()=>inspectPeriodicTransportReview(input),{code:'VALIDATION_FAILED'});
});

test('rejects unequal conditions, axes, units, quadrature and hidden absolute conductivity',async()=>{
  for (const change of [d=>d.temperatureK++,d=>d.carrierType='p-type',d=>d.carrierCondition.value=2e18,
    d=>d.volume.value++,d=>d.volume.unit='cm^3',d=>d.tensorFrame='laboratory-cartesian',
    d=>d.units.seebeck='µV/K',d=>d.spinCount=1,d=>d.siteMappingId='other',
    d=>d.calculationMethodId='other',d=>d.timeConvention='scattering',
    d=>d.units.conductivity={basis:'source-conductivity',unit:'S/m',relaxationTime:'included'},
    d=>d.grid.points[0].weight=0,d=>d.grid.points.pop(),d=>d.grid.points[1]=d.grid.points[0],
    d=>d.grid=fixture([3],0.5).reports[0].declaration.grid]) {
    const input=fixture();
    change(input.reports[1].declaration);
    assert.equal((await inspectPeriodicTransportReview(input)).status,'withheld');
  }
});

test('distinguishes signed chemical potential from density and does not infer absolute mobility',async()=>{
  const input=fixture();
  for (const row of input.reports) row.declaration.carrierCondition={kind:'chemical-potential',unit:'eV',value:-0.05};
  const outcome=await inspectPeriodicTransportReview(input);
  assert.equal(outcome.status,'metadata-comparable');
  for(const key of ['groupVelocity','absoluteConductivity','mobility','dynamics','ZT']) assert.ok(outcome.withheld[key]);
  input.reports[1].declaration.carrierCondition.value=0.05;
  assert.equal((await inspectPeriodicTransportReview(input)).status,'withheld');
  input.reports[1].declaration.carrierCondition={kind:'carrier-density',unit:'cm^-3',value:-1};
  assert.equal((await inspectPeriodicTransportReview(input)).status,'withheld');
});

test('rejects reused evidence, malformed input and unsupported wire operations',async()=>{
  const input=fixture();
  input.reports[2].fileSHA256=input.reports[0].fileSHA256;
  assert.equal((await dispatch(input)).value.status,'withheld');
  assert.equal((await dispatch({...input,reports:[null,...input.reports]})).value.rows[0].status,'withheld');
  assert.equal((await dispatch(input,AbortSignal.abort())).error.code,'CANCELLED');
  assert.equal((await dispatch({...input,claim:'compute'})).ok,false);
  assert.equal((await dispatch({...input,reports:Array(9).fill(0)})).ok,false);
  assert.equal(JSON.parse(await dispatchPeriodicTransportReviewAgent(' '.repeat(2097153))).error.code,'RESOURCE_LIMIT');
});
