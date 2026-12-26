import test from 'node:test';
import assert from 'node:assert/strict';
import { canonical } from '../packages/imports/src/json.ts';
import { sha256Text } from '../packages/chains/src/sha256.ts';
import { inspectMotionInversionReview as inspect, dispatchMotionInversionReviewAgent as send }
  from '../packages/sdk/src/motion-inversion-review.mjs';

const pin=data=>sha256Text(canonical(data));
const identity=[[1,0,0],[0,1,0],[0,0,1]];
const seal=async x=>{x.selected.projectionSHA256=await pin(x.projection);return x};
async function synthetic() {
  // Hand-entered, artificial consistency controls. The numbers describe no material.
  const vectorsAngstrom=identity;
  const selected={structureId:'demo:cell',structureSHA256:'a'.repeat(64),sourceId:'demo:source',
    sourceSHA256:'b'.repeat(64),methodId:'demo:metadata',frameId:'demo:xyz',
    cellSHA256:await pin({id:'demo:cell',lattice:{vectors:vectorsAngstrom}}),
    symmetry:'declared-spatial-inversion',reciprocalConvention:'excludes-2pi'};
  const report={schema:'declared-projected-bands@2',status:'supplied-unverified',basis:{decision:'complete-unverified'},
    structureId:selected.structureId,structureSHA256:selected.structureSHA256,energyZero:'demo-zero',
    spinRepresentation:'total-spinor-no-axis',sourceEvidence:{calculationId:selected.sourceId,
      fileSHA256:selected.sourceSHA256,note:'Synthetic control'},entries:[]};
  const projection={frameId:selected.frameId,methodId:selected.methodId,reciprocalConvention:selected.reciprocalConvention,report};
  const branches=[1,-1].map(sign=>{
    const context={crystalId:selected.structureId,crystalSHA256:selected.structureSHA256,sourceId:selected.sourceId,
      sourceSHA256:selected.sourceSHA256,sourceEvidenceNote:'Synthetic control',referenceFrameId:selected.frameId,
      frameKind:'crystal-cartesian',kCartesian:[sign*.2,0,0],reciprocalUnit:'angstrom^-1',reciprocalConvention:selected.reciprocalConvention,
      energyZero:report.energyZero,stateId:sign===1?'demo:a':'demo:b',bandIndex:3,spinConvention:'total-spinor',
      spinState:'total-spinor-no-axis',pathOnly:false,degeneracyState:'nondegenerate',
      stateContinuity:'isolated-away-from-crossings',continuityEvidence:'Synthetic control only'};
    const axes=identity.map((vector,i)=>({axisId:'xyz'[i],vector,step:.01,stepUnit:'angstrom^-1'}));
    const finiteDifferences=[];
    report.entries.push({band:3,k:context.kCartesian,energy:1});
    for (const axis of axes) for(const side of ['plus','minus']){
      const delta=side==='plus'?.01:-.01;
      const kCartesian=context.kCartesian.map((x,i)=>x+delta*axis.vector[i]);
      const energy=axis.axisId==='x'?1+sign*delta:1;
      report.entries.push({band:3,k:[...kCartesian],energy});
      finiteDifferences.push({axisId:axis.axisId,side,kCartesian,energy,energyUnit:'eV',sourceId:selected.sourceId,context});
    }
    return {binding:{bandIndex:3,cellSHA256:selected.cellSHA256,frameId:selected.frameId,energyEV:1,
      kCartesian:context.kCartesian,methodId:selected.methodId,sourceSHA256:selected.sourceSHA256,stateId:context.stateId},
      claim:{schema:'electron-motion-claim@1',context,axes,finiteDifferences,
        gradient:{context,sourceId:selected.sourceId,unit:'eV*angstrom',components:[sign,0,0]},
        velocity:{context,sourceId:selected.sourceId,unit:'m/s',components:[sign*24180,0,0]}}};
  });
  return seal({selected,vectorsAngstrom,branches,projection});
}
const agent=(input,signal)=>send(JSON.stringify({protocolVersion:1,requestId:'check',method:'catalogue.motion-inversion-review',
  arguments:[input]}),signal).then(JSON.parse);

test('two ordered branch witnesses retain scope and agent parity',async()=>{
  const x=await synthetic(),native=await inspect(x);
  assert.equal(native.status,'consistent-under-declared-inversion');
  assert.deepEqual((await agent(x)).value,native);
  assert.equal(native.bulkTransport,false);
  assert.equal(native.spinDirectionInferred,false);
  assert.equal(native.orbitalPhaseInferred,false);
  x.branches.reverse();
  assert.deepEqual((await inspect(x)).rows.map(r=>r.stateId),['demo:b','demo:a']);
});
test('all six sample joins are required even if the central claim is arithmetically intact',async()=>{
  for(const change of [a=>a.splice(3,1),a=>a[3].energy+=.1,a=>a[3].degeneracyGroup='crossing',a=>a.push(a[3])]){
    const x=await synthetic();change(x.projection.report.entries);
    const result=await inspect(await seal(x));
    assert.equal(result.status,'withheld');
    assert.equal(result.rows[0].missingSamples[0].ordinal,2);
    assert.equal(result.rows[1].reasons.length,0);
  }
});
test('unlabelled energy ties withhold a centre or side sample without assuming a physical degeneracy',async()=>{
  for(const index of [0,3,7,12]){
    const x=await synthetic();
    const entries=x.projection.report.entries;
    entries.push({...entries[index],band:4});
    const result=await inspect(await seal(x));
    assert.equal(result.status,'withheld');
    const branch=Number(index>=7), row=result.rows[branch];
    assert.deepEqual(result.rows[1-branch].reasons,[]);
    const why=index%7===0?row.reasons:row.missingSamples[0].reasons;
    assert(why.includes('projection-energy-tie-unresolved'));
    assert.deepEqual((await agent(x)).value,result);
  }
});
test('bad binding, order, frame, unit and provenance retain branch position',async()=>{
  for(const change of [b=>b.binding.stateId='other',b=>b.binding.methodId='other',
    b=>b.binding.cellSHA256='f'.repeat(64),b=>b.binding.sourceSHA256='e'.repeat(64),
    b=>b.binding.energyEV=.9,b=>b.claim.axes.reverse(),b=>b.claim.context.pathOnly=true,
    b=>b.claim.context.stateContinuity='crossing',b=>b.claim.context.degeneracyState='unknown',
    b=>b.claim.context.reciprocalConvention='includes-2pi',b=>b.claim.gradient.unit='eV',
    b=>b.claim.velocity.unit='km/s',b=>b.claim.axes[2].step=.02,
    b=>b.claim.finiteDifferences[3].kCartesian[2]+=.001,b=>b.claim.finiteDifferences.pop()]){
    const x=await synthetic();change(x.branches[1]);
    const r=await inspect(x);
    assert.equal(r.status,'withheld');assert(r.rows[1].reasons.length);assert(!r.rows[0].reasons.length);
  }
});
test('matching branch arithmetic alone cannot certify inversion',async()=>{
  const x=await synthetic();
  x.branches[1].claim.velocity.components[0]=24180;
  x.branches[1].claim.gradient.components[0]=1;
  const a=x.branches[1].claim.finiteDifferences;
  [a[0].energy,a[1].energy]=[a[1].energy,a[0].energy];
  x.projection.report.entries[8].energy=a[0].energy;
  x.projection.report.entries[9].energy=a[1].energy;
  assert.deepEqual((await inspect(await seal(x))).reasons,['inversion-stencil-energy-mismatch','inversion-velocity-mismatch']);
});
test('reject stale packets, wrong cell, added flags and pre-aborted calls',async()=>{
  for(const change of [x=>x.selected.methodId='renamed',x=>x.selected.symmetry='time-reversal',
    x=>x.vectorsAngstrom[0][0]=2,x=>x.projection.report.entries[1].energy=9,
    x=>x.selected.reciprocalConvention='unknown',x=>x.accept=true]){
    const x=await synthetic();change(x);
    await assert.rejects(inspect(x));
    const reply=await agent(x);assert(!reply.ok && !Object.hasOwn(reply,'value'));
  }
  assert.equal((await agent(await synthetic(),AbortSignal.abort())).error.code,'CANCELLED');
});
