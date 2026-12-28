import test from 'node:test';
import assert from 'node:assert/strict';
import { canonical } from '../packages/imports/src/json.ts';
import { sha256Text } from '../packages/chains/src/sha256.ts';
import { inspectElectronMotionClaimMetadata } from '../packages/data/src/electron-motion-claim-metadata.ts';
import { inspectMotionInversionReview } from '../packages/sdk/src/motion-inversion-review.mjs';
import { inspectRefinedBandVelocityEvidence } from '../packages/sdk/src/refined-band-velocity.mjs';

const pin = data => sha256Text(canonical(data));
const identity = [[1,0,0],[0,1,0],[0,0,1]];
const seal = async value => { value.selected.projectionSHA256 = await pin(value.projection); return value; };

async function synthetic() {
  const selected = { structureId:'demo:cell', structureSHA256:'a'.repeat(64), sourceId:'demo:source',
    sourceSHA256:'b'.repeat(64), derivativeSourceId:'demo:separate-derivative', derivativeSourceSHA256:'c'.repeat(64),
    methodId:'demo:metadata', frameId:'demo:xyz',
    cellSHA256:await pin({id:'demo:cell', lattice:{vectors:identity}}),
    symmetry:'declared-spatial-inversion', reciprocalConvention:'excludes-2pi' };
  const report = { schema:'declared-projected-bands@2', status:'supplied-unverified', basis:{decision:'complete-unverified'},
    structureId:selected.structureId, structureSHA256:selected.structureSHA256, energyZero:'demo-zero',
    spinRepresentation:'total-spinor-no-axis', sourceEvidence:{calculationId:selected.sourceId,
      fileSHA256:selected.sourceSHA256,note:'Synthetic control'}, entries:[] };
  const projection = { frameId:selected.frameId, methodId:selected.methodId,
    reciprocalConvention:selected.reciprocalConvention, report };
  const branches = [1,-1].map(sign => {
    const context = { crystalId:selected.structureId, crystalSHA256:selected.structureSHA256, sourceId:selected.sourceId,
      sourceSHA256:selected.sourceSHA256, sourceEvidenceNote:'Synthetic control', referenceFrameId:selected.frameId,
      frameKind:'crystal-cartesian', kCartesian:[sign*.2,0,0], reciprocalUnit:'angstrom^-1',
      reciprocalConvention:selected.reciprocalConvention, energyZero:report.energyZero,
      stateId:sign===1?'demo:a':'demo:b', bandIndex:3, spinConvention:'total-spinor',
      spinState:'total-spinor-no-axis', pathOnly:false, degeneracyState:'nondegenerate',
      stateContinuity:'isolated-away-from-crossings', continuityEvidence:'Synthetic control only' };
    const axes = identity.map((vector,i) => ({axisId:'xyz'[i], vector, step:.01, stepUnit:'angstrom^-1'}));
    const finiteDifferences = [];
    report.entries.push({band:3, k:context.kCartesian, energy:1});
    for (const axis of axes) for (const side of ['plus','minus']) {
      const delta = side==='plus'?.01:-.01;
      const kCartesian = context.kCartesian.map((x,i) => x + delta*axis.vector[i]);
      const energy = axis.axisId==='x' ? 1+sign*delta : 1;
      if (!report.entries.some(row => row.band===3 && row.k.every((x,i)=>x===kCartesian[i])))
        report.entries.push({band:3, k:[...kCartesian], energy});
      finiteDifferences.push({axisId:axis.axisId, side, kCartesian, energy, energyUnit:'eV', sourceId:selected.sourceId, context});
    }
    const levels = [.01,.005,.0025].map(step => {
      const samples = axes.flatMap(axis => ['plus','minus'].map(side => {
        const delta=(side==='plus'?1:-1)*step;
        const kCartesian=context.kCartesian.map((x,i)=>x+delta*axis.vector[i]);
        const energyEV=1+(axis.axisId==='x'?sign*delta:0);
        if (!report.entries.some(row=>row.band===3&&row.k.every((x,i)=>x===kCartesian[i])))
          report.entries.push({band:3,k:[...kCartesian],energy:energyEV});
        return {axisId:axis.axisId,side,kCartesian,energyEV,stateId:context.stateId,bandIndex:context.bandIndex};
      }));
      return {step,stepUnit:'angstrom^-1',samples};
    });
    return { binding:{bandIndex:3,cellSHA256:selected.cellSHA256,frameId:selected.frameId,energyEV:1,
        kCartesian:context.kCartesian,methodId:selected.methodId,sourceSHA256:selected.sourceSHA256,stateId:context.stateId},
      claim:{schema:'electron-motion-claim@1',context,axes,finiteDifferences,
        gradient:{context,sourceId:selected.sourceId,unit:'eV*angstrom',components:[sign,0,0]},
        velocity:{context,sourceId:selected.sourceId,unit:'m/s',components:[sign*24180,0,0]}},
      velocityEvidence:{schema:'refined-band-velocity-evidence@1',context,axes,levels,
        derivative:{basisId:context.referenceFrameId+':cartesian-angstrom^-1',components:[sign,0,0],unit:'eV*angstrom',
          sourceId:selected.derivativeSourceId,sourceSHA256:selected.derivativeSourceSHA256,
          hbarEVSeconds:6.582119569e-16,hbarSource:'CODATA-2022-eV-s'},
        velocity:{components:[sign*24180,0,0],unit:'m/s',reciprocalConvention:context.reciprocalConvention}} };
  });
  return seal({selected,vectorsAngstrom:identity,branches,projection});
}

test('separate refined contexts reject contradictory state controls and preserve the matching control', async () => {
  const matching = await inspectMotionInversionReview(await synthetic());
  assert.equal(matching.status,'consistent-under-declared-inversion');
  const mutations = [
    context => { context.stateContinuity='crossing'; },
    context => { context.degeneracyState='unknown'; },
    context => { context.pathOnly=true; },
    context => { context.reciprocalUnit='bohr^-1'; },
    context => { context.frameKind='fractional'; },
    context => { context.energyZero='other-zero'; },
    context => { context.crystalId='other:cell'; context.crystalSHA256='d'.repeat(64); },
    context => { context.spinConvention='spinless'; context.spinState='spinless'; },
    context => { context.spinConvention='constructor'; context.spinState='constructor'; },
    context => { context.spinConvention='__proto__'; context.spinState='__proto__'; }
  ];
  for (const mutate of mutations) {
    const value=await synthetic();
    const branch=value.branches[0];
    branch.velocityEvidence.context=structuredClone(branch.claim.context);
    mutate(branch.velocityEvidence.context);
    const result=await inspectMotionInversionReview(value);
    assert.equal(result.status,'withheld');
    assert.ok(result.rows[0].reasons.length>0);
  }
});

test('keeps evidence-note limits and rejects overlong notes without prototype exceptions', async () => {
  const value=await synthetic(), evidence=value.branches[0].velocityEvidence;
  evidence.context=structuredClone(evidence.context);
  evidence.context.sourceEvidenceNote='n'.repeat(161);
  evidence.context.continuityEvidence='c'.repeat(256);
  assert.equal(inspectRefinedBandVelocityEvidence(evidence).status,'consistent-unverified');
  evidence.context.continuityEvidence='c'.repeat(257);
  assert.throws(()=>inspectRefinedBandVelocityEvidence(evidence),error=>error.code==='INVALID_CONTEXT');
  for (const spinConvention of ['constructor','__proto__']) {
    evidence.context.continuityEvidence='Synthetic control only';
    evidence.context.spinConvention=spinConvention;
    evidence.context.spinState=spinConvention;
    assert.throws(()=>inspectRefinedBandVelocityEvidence(evidence),error=>error.code==='INVALID_CONTEXT');
  }
});

test('requires primitive spin labels and identity pins at both context boundaries', async () => {
  const base=await synthetic();
  assert.equal(inspectElectronMotionClaimMetadata(base.branches[0].claim).status,'arithmetic-consistent');
  for (const spinConvention of [['spinless'], {toString:null}]) {
    const claim=structuredClone(base.branches[0].claim);
    claim.context.spinConvention=spinConvention;
    claim.context.spinState='spinless';
    assert.doesNotThrow(()=>assert.equal(inspectElectronMotionClaimMetadata(claim).status,'withheld'));
    const evidence=structuredClone(base.branches[0].velocityEvidence);
    evidence.context.spinConvention=spinConvention;
    evidence.context.spinState='spinless';
    assert.throws(()=>inspectRefinedBandVelocityEvidence(evidence),error=>error.code==='INVALID_CONTEXT');
  }
  for (const field of ['crystalSHA256','sourceSHA256']) {
    const claim=structuredClone(base.branches[0].claim);
    claim.context[field]=['a'.repeat(64)];
    assert.equal(inspectElectronMotionClaimMetadata(claim).status,'withheld');
  }
});
