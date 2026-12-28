import { inspectJson } from '../../contracts/src/json.ts';

const HBAR_EV_S=6.582119569e-16, ANGSTROM_M=1e-10, TWO_PI=2*Math.PI;
const TOL={stepMin:1e-5,stepMax:.05,gradientAbsEVAngstrom:1e-6,gradientRel:1e-3,
  refinementAbsEVAngstrom:1e-6,refinementRel:1e-2,velocityAbsMetersPerSecond:100,
  velocityRel:1e-2,pointAbsAngstromInverse:1e-10};
const exact=(x,fields)=>!!x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).sort().join(',')===fields;
const vec=x=>Array.isArray(x)&&x.length===3&&x.every(Number.isFinite);
const pin=x=>typeof x==='string'&&/^[a-f0-9]{64}$/.test(x);
const id=x=>typeof x==='string'&&x.length>0&&x.length<=160&&x===x.trim();
const label=x=>typeof x==='string'&&x.length>0&&x.length<=256&&x===x.trim()&&!/[\x00-\x1f\x7f]/.test(x);
const close=(a,b,abs,rel)=>Math.abs(a-b)<=abs+rel*Math.max(Math.abs(a),Math.abs(b));
const fail=code=>{throw Object.assign(Error('Refined band velocity evidence unavailable.'),{code});};
const spinPairs={spinless:['spinless'],collinear:['up','down'],'total-spinor':['total-spinor-no-axis']};

/** Check supplied three-level Cartesian stencils against a separately declared derivative source. */
export function inspectRefinedBandVelocityEvidence(input) {
  inspectJson(input,{maxBytes:196608,maxDepth:14,maxNodes:15000});
  if(!exact(input,'axes,context,derivative,levels,schema,velocity')||input.schema!=='refined-band-velocity-evidence@1') fail('INVALID_PACKET');
  const {context,axes,levels,derivative,velocity}=input;
  const allowedSpinStates=typeof context?.spinConvention==='string'&&Object.hasOwn(spinPairs,context.spinConvention)
    ?spinPairs[context.spinConvention]:undefined;
  if(!exact(context,'bandIndex,continuityEvidence,crystalId,crystalSHA256,degeneracyState,energyZero,frameKind,kCartesian,pathOnly,reciprocalConvention,reciprocalUnit,referenceFrameId,sourceEvidenceNote,sourceId,sourceSHA256,spinConvention,spinState,stateContinuity,stateId')||
    !id(context.crystalId)||!pin(context.crystalSHA256)||!id(context.sourceId)||!pin(context.sourceSHA256)||!label(context.sourceEvidenceNote)||
    !id(context.referenceFrameId)||context.frameKind!=='crystal-cartesian'||!vec(context.kCartesian)||context.kCartesian.every(x=>x===0)||
    context.reciprocalUnit!=='angstrom^-1'||!['includes-2pi','excludes-2pi'].includes(context.reciprocalConvention)||
    !id(context.energyZero)||!id(context.stateId)||!Number.isSafeInteger(context.bandIndex)||context.bandIndex<1||context.pathOnly!==false||
    !label(context.continuityEvidence)||!allowedSpinStates?.includes(context.spinState)||
    context.degeneracyState!=='nondegenerate'||context.stateContinuity!=='isolated-away-from-crossings') fail('INVALID_CONTEXT');
  if(!Array.isArray(axes)||axes.length!==3||axes.some((a,i)=>!a||typeof a!=='object'||Array.isArray(a)||typeof a.axisId!=='string'||a.axisId!=='xyz'[i]||
    !vec(a.vector)||a.vector.some((x,j)=>x!==Number(i===j)))) fail('CARTESIAN_BASIS_REQUIRED');
  if(!Array.isArray(levels)||levels.length!==3||!exact(derivative,'basisId,components,hbarEVSeconds,hbarSource,sourceId,sourceSHA256,unit')||
    !vec(derivative.components)||derivative.unit!=='eV*angstrom'||derivative.hbarEVSeconds!==HBAR_EV_S||
    derivative.hbarSource!=='CODATA-2022-eV-s'||derivative.basisId!==context.referenceFrameId+':cartesian-angstrom^-1'||
    !id(derivative.sourceId)||derivative.sourceId===context.sourceId||!pin(derivative.sourceSHA256)||derivative.sourceSHA256===context.sourceSHA256) fail('INDEPENDENT_DERIVATIVE_DECLARATION_REQUIRED');
  if(!exact(velocity,'components,reciprocalConvention,unit')||!vec(velocity.components)||velocity.unit!=='m/s'||
    velocity.reciprocalConvention!==context.reciprocalConvention) fail('VELOCITY_UNIT_OR_CONVENTION_MISMATCH');
  const steps=[], gradients=[]; let referenceState=null, referenceBand=null;
  for(let levelIndex=0;levelIndex<3;levelIndex++) {
    const level=levels[levelIndex], expectedStep=levelIndex===0?level?.step:steps[0]/(2**levelIndex);
    if(!exact(level,'samples,step,stepUnit')||!Number.isFinite(level.step)||level.step<TOL.stepMin||level.step>TOL.stepMax||
      level.stepUnit!=='angstrom^-1'||(levelIndex>0&&level.step!==expectedStep)||!Array.isArray(level.samples)||level.samples.length!==6) fail('INVALID_REFINEMENT_LEVEL');
    if(levelIndex===0) steps.push(level.step); else steps.push(level.step);
    const pairs=new Map();
    for(const sample of level.samples) {
      if(!exact(sample,'axisId,bandIndex,energyEV,kCartesian,side,stateId')||!vec(sample.kCartesian)||!Number.isFinite(sample.energyEV)||
        !['x','y','z'].includes(sample.axisId)||!['plus','minus'].includes(sample.side)||!id(sample.stateId)||!Number.isSafeInteger(sample.bandIndex)) fail('INVALID_STENCIL_SAMPLE');
      const key=sample.axisId+':'+sample.side;if(pairs.has(key)) fail('DUPLICATE_STENCIL_SAMPLE');pairs.set(key,sample);
      if(sample.bandIndex!==context.bandIndex||sample.stateId!==context.stateId) fail('STATE_TRACKING_BREAK');
      const sign=sample.side==='plus'?1:-1, axis='xyz'.indexOf(sample.axisId);
      const displacement=sample.kCartesian.map((x,i)=>x-context.kCartesian[i]);
      if(displacement.some((value,i)=>Math.abs(value-(i===axis?sign*level.step:0))>TOL.pointAbsAngstromInverse))
        fail('STENCIL_POINT_MISMATCH');
      if(referenceState===null){referenceState=sample.stateId;referenceBand=sample.bandIndex;}
      if(referenceState!==sample.stateId||referenceBand!==sample.bandIndex) fail('STATE_TRACKING_BREAK');
    }
    if(pairs.size!==6) fail('INCOMPLETE_STENCIL');
    const gradient='xyz'.split('').map(axis=>{
      const plus=pairs.get(axis+':plus'),minus=pairs.get(axis+':minus');
      if(!plus||!minus) fail('INCOMPLETE_STENCIL');
      return (plus.energyEV-minus.energyEV)/(2*level.step);
    });
    if(!vec(gradient)) fail('NONFINITE_GRADIENT');
    gradients.push(gradient);
  }
  for(let axis=0;axis<3;axis++) {
    const coarse=gradients[0][axis], middle=gradients[1][axis], refined=gradients[2][axis], independent=derivative.components[axis];
    const coarseChange=Math.abs(coarse-middle), fineChange=Math.abs(middle-refined);
    if(!close(coarse,middle,TOL.refinementAbsEVAngstrom,TOL.refinementRel)||
       !close(middle,refined,TOL.refinementAbsEVAngstrom,TOL.refinementRel)||
       fineChange>TOL.refinementAbsEVAngstrom+0.75*coarseChange) fail('REFINEMENT_NOT_CONVERGED');
    if(!close(refined,independent,TOL.gradientAbsEVAngstrom,TOL.gradientRel)) fail('DERIVATIVE_REFINEMENT_MISMATCH');
  }
  const factor=ANGSTROM_M/HBAR_EV_S*(context.reciprocalConvention==='includes-2pi'?1:1/TWO_PI);
  const derived=derivative.components.map(x=>x*factor);
  if(!derived.every(Number.isFinite)) fail('NONFINITE_VELOCITY');
  for(let i=0;i<3;i++) if(!close(velocity.components[i],derived[i],TOL.velocityAbsMetersPerSecond,TOL.velocityRel)) fail('VELOCITY_MISMATCH');
  return Object.freeze({schema:'refined-band-velocity-review@1',status:'consistent-unverified',
    gradientLevelsEVAngstrom:gradients.map(x=>Object.freeze([...x])),stepAngstromInverse:steps,
    derivativeVelocityMetersPerSecond:Object.freeze(derived),declaredVelocityMetersPerSecond:Object.freeze([...velocity.components]),
    hbarEVSeconds:HBAR_EV_S,reciprocalConvention:context.reciprocalConvention,
    tolerances:Object.freeze({...TOL}),trust:'caller-supplied-unverified',independentProvenanceEstablished:false,
    physicalQualification:false,solverExecuted:false});
}
