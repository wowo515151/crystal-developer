import { inspectJson } from '../../contracts/src/json.ts';
import { canonical,freeze } from '../../imports/src/json.ts';
import { sha256Text } from '../../chains/src/sha256.ts';
import { inspectElectronMotionClaimMetadata, matchElectronMotionClaimToProjection }
  from '../../data/src/electron-motion-claim-metadata.ts';
import { inspectRefinedBandVelocityEvidence } from './refined-band-velocity.mjs';

const method='catalogue.motion-inversion-review';
const limits={maxBytes:2097152,maxDepth:22,maxNodes:150000,maxArrayLength:4096,maxProperties:64};
const same=(a,b)=>canonical(a)===canonical(b);
const pin=x=>typeof x==='string' && /^[a-f0-9]{64}$/.test(x);
const id=x=>typeof x==='string' && /^[a-zA-Z0-9][a-zA-Z0-9._:/-]{0,127}$/.test(x) &&
  !/^(unknown|none|missing|unresolved|unspecified|na)$/i.test(x);
const vector=x=>Array.isArray(x)&&x.length===3&&x.every(Number.isFinite);
function check(ok,code='VALIDATION_FAILED') {
  if (!ok) throw Object.assign(Error('Motion comparison unavailable.'),{code});
}
function keys(value,fields) {
  check(value && typeof value==='object' && !Array.isArray(value) && Object.keys(value).sort().join(',')===fields);
}
function active(signal) { check(!signal?.aborted,'CANCELLED'); }

function inspectBranch(item,index,selected,projection,cell) {
  const reasons=[];
  const result={index,stateId:null,selectedEnergyEV:null,missingSamples:[],reasons};
  try {
    keys(item,'binding,claim,velocityEvidence');
    const {binding,claim,velocityEvidence}=item;
    keys(binding,'bandIndex,cellSHA256,energyEV,frameId,kCartesian,methodId,sourceSHA256,stateId');
    check(id(binding.stateId) && Number.isSafeInteger(binding.bandIndex) && binding.bandIndex>0 &&
      vector(binding.kCartesian) && Number.isFinite(binding.energyEV));
    result.stateId=binding.stateId;
    const report=inspectElectronMotionClaimMetadata(claim);
    reasons.push(...report.reasons);
    let refinedVelocity;
    try { refinedVelocity=inspectRefinedBandVelocityEvidence(velocityEvidence); }
    catch (error) { reasons.push('refined-velocity-evidence-unavailable:'+(typeof error?.code==='string'?error.code:'INVALID_PACKET')); }
    const c=claim.context;
    if (!c || report.status!=='arithmetic-consistent') return result;
    if (binding.stateId!==c.stateId || binding.bandIndex!==c.bandIndex || !same(binding.kCartesian,c.kCartesian))
      reasons.push('selected-state-or-wavevector-mismatch');
    if (c.crystalId!==selected.structureId || c.crystalSHA256!==selected.structureSHA256 ||
        binding.cellSHA256!==selected.cellSHA256) reasons.push('cell-identity-mismatch');
    if (binding.frameId!==selected.frameId || c.referenceFrameId!==selected.frameId ||
        c.reciprocalConvention!==selected.reciprocalConvention) reasons.push('frame-or-2pi-mismatch');
    if (c.sourceId!==selected.sourceId || c.sourceSHA256!==selected.sourceSHA256 ||
        binding.sourceSHA256!==selected.sourceSHA256 || binding.methodId!==selected.methodId)
      reasons.push('method-or-source-mismatch');
    const vc=velocityEvidence?.context;
    if (!vc || !same(vc,c) || vc.stateId!==c.stateId || vc.bandIndex!==c.bandIndex || !same(vc.kCartesian,c.kCartesian) ||
        vc.sourceId!==c.sourceId || vc.sourceSHA256!==c.sourceSHA256 ||
        vc.reciprocalConvention!==c.reciprocalConvention || vc.referenceFrameId!==c.referenceFrameId)
      reasons.push('refined-velocity-state-or-frame-mismatch');
    if (velocityEvidence?.derivative?.sourceId!==selected.derivativeSourceId ||
        velocityEvidence?.derivative?.sourceSHA256!==selected.derivativeSourceSHA256)
      reasons.push('refined-derivative-provenance-mismatch');
    if (claim.axes.some(a=>a.step!==claim.axes[0].step)) reasons.push('uniform-steps-required');
    if (claim.axes.some((a,i)=>a.axisId!=='xyz'[i] || a.vector.some((x,j)=>x!==Number(i===j))))
      reasons.push('ordered-positive-cartesian-frame-required');
    const match=kCartesian=>matchElectronMotionClaimToProjection({...c,kCartesian},projection,cell,selected.structureSHA256);
    const central=match(binding.kCartesian);
    if (central.status!=='matched') reasons.push(...central.reasons);
    else if (central.selected.energy!==binding.energyEV) reasons.push('central-energy-mismatch');
    else {
      result.selectedEnergyEV=binding.energyEV;
      result.selectedFractionalK=central.selected.kFractional;
    }
    const witnesses=new Set([canonical(result.selectedFractionalK??null)]);
    for (const [ordinal,point] of claim.finiteDifferences.entries()) {
      const witness=match(point.kCartesian);
      if (witness.status==='matched') witnesses.add(canonical(witness.selected.kFractional));
      if (witness.status!=='matched' || witness.selected.energy!==point.energy) {
        result.missingSamples.push({ordinal,axis:point.axisId,side:point.side,
          reasons:witness.status==='matched'?['sample-energy-mismatch']:witness.reasons});
      }
    }
    if (result.missingSamples.length) reasons.push('unbound-stencil-samples');
    if (refinedVelocity) for (const [levelIndex,level] of velocityEvidence.levels.entries())
      for (const [sampleIndex,point] of level.samples.entries()) {
        const witness=match(point.kCartesian);
        if (witness.status!=='matched' || witness.selected.bandIndex!==c.bandIndex || witness.selected.energy!==point.energyEV)
          result.missingSamples.push({ordinal:6+levelIndex*6+sampleIndex,axis:point.axisId,side:point.side,
            reasons:witness.status==='matched'?['refinement-sample-energy-or-band-mismatch']:witness.reasons});
      }
    if (result.missingSamples.length && !reasons.includes('unbound-stencil-samples')) reasons.push('unbound-refinement-stencil-samples');
    if (witnesses.size!==7) reasons.push('distinct-seven-point-stencil-required');
    if (!reasons.length) {
      result.declaredVelocity=report.declaredVelocityMetersPerSecond;
      result.refinedVelocity=refinedVelocity;
    }
  } catch { reasons.push('invalid-branch'); }
  return result;
}

// Read a supplied projection report as inert text. No provider or structure host is loaded.
export async function inspectMotionInversionReview(input,signal) {
  active(signal);
  inspectJson(input,limits);
  const request=JSON.parse(JSON.stringify(input));
  keys(request,'branches,projection,selected,vectorsAngstrom');
  const {branches,selected,vectorsAngstrom}=request;
  keys(request.projection,'frameId,methodId,reciprocalConvention,report');
  const {report:projection}=request.projection;
  check(request.projection.frameId===selected.frameId && request.projection.methodId===selected.methodId &&
    request.projection.reciprocalConvention===selected.reciprocalConvention);
  keys(selected,'cellSHA256,derivativeSourceId,derivativeSourceSHA256,frameId,methodId,projectionSHA256,reciprocalConvention,sourceId,sourceSHA256,structureId,structureSHA256,symmetry');
  check([selected.structureId,selected.frameId,selected.methodId,selected.sourceId,selected.derivativeSourceId].every(id) &&
    [selected.cellSHA256,selected.derivativeSourceSHA256,selected.projectionSHA256,selected.structureSHA256,selected.sourceSHA256].every(pin) &&
    selected.symmetry==='declared-spatial-inversion' && ['includes-2pi','excludes-2pi'].includes(selected.reciprocalConvention));
  check(Array.isArray(vectorsAngstrom)&&vectorsAngstrom.length===3&&vectorsAngstrom.every(vector) &&
    Array.isArray(branches)&&branches.length===2);
  const cell={id:selected.structureId,lattice:{vectors:vectorsAngstrom}};
  check(await sha256Text(canonical(cell))===selected.cellSHA256 && await sha256Text(canonical(request.projection))===selected.projectionSHA256);
  active(signal);
  check(projection.schema==='declared-projected-bands@2' && projection.structureId===cell.id &&
    projection.structureSHA256===selected.structureSHA256 && projection.entries.length<=4096 &&
    projection.entries.every(p=>p && vector(p.k) && Number.isSafeInteger(p.band) && p.band>0 && Number.isFinite(p.energy)));
  const rows=branches.map((item,index)=>inspectBranch(item,index,selected,projection,cell));
  const reasons=[];
  if (rows.some(r=>r.reasons.length)) reasons.push('incomplete-branch-evidence');
  else {
    const [a,b]=branches.map(r=>r.claim);
    if (rows[0].stateId===rows[1].stateId || a.context.bandIndex!==b.context.bandIndex ||
        a.context.energyZero!==b.context.energyZero || !same(a.axes,b.axes)) reasons.push('incompatible-branch-pair');
    if (a.context.kCartesian.every(x=>x===0) ||
        a.context.kCartesian.some((x,i)=>Math.abs(x+b.context.kCartesian[i])>1e-10)) reasons.push('distinct-opposite-k-required');
    if (rows[0].selectedFractionalK.every((x,i)=>{
      const delta=x-rows[1].selectedFractionalK[i];
      return Math.abs(delta-Math.round(delta))<=1e-8;
    })) reasons.push('same-reciprocal-image');
    if (rows[0].selectedEnergyEV!==rows[1].selectedEnergyEV) reasons.push('inversion-energy-mismatch');
    if (a.finiteDifferences.some(point=>point.energy!==b.finiteDifferences.find(other=>
        other.axisId===point.axisId && other.side!==point.side)?.energy))
      reasons.push('inversion-stencil-energy-mismatch');
    if (rows[0].declaredVelocity.some((x,i)=>Math.abs(x+rows[1].declaredVelocity[i])>1000))
      reasons.push('inversion-velocity-mismatch');
  }
  active(signal);
  return freeze({schema:'motion-inversion-review@1',selected,rows,reasons,
    status:reasons.length?'withheld':'consistent-under-declared-inversion',
    trust:'caller-supplied-unverified',symmetryEstablished:false,bulkTransport:false,
    timeReversalAssumed:false,spinDirectionInferred:false,orbitalPhaseInferred:false,solverExecuted:false,
    scientificQualification:false,velocityPrediction:false});
}

export async function dispatchMotionInversionReviewAgent(text,signal) {
  let requestId='invalid-request';
  try {
    active(signal);
    check(typeof text==='string' && new TextEncoder().encode(text).length<=limits.maxBytes,'RESOURCE_LIMIT');
    const command=JSON.parse(text);
    inspectJson(command,{...limits,maxDepth:24,maxNodes:150012});
    keys(command,'arguments,method,protocolVersion,requestId');
    check(command.protocolVersion===1 && command.method===method && id(command.requestId) &&
      Array.isArray(command.arguments) && command.arguments.length===1);
    requestId=command.requestId;
    const value=await inspectMotionInversionReview(command.arguments[0],signal);
    return JSON.stringify({protocolVersion:1,method,requestId,ok:true,value});
  } catch(error) {
    const code=['CANCELLED','RESOURCE_LIMIT'].includes(error?.code)?error.code:'VALIDATION_FAILED';
    return JSON.stringify({protocolVersion:1,method,requestId,ok:false,
      error:{code,message:'Motion comparison unavailable.',diagnostics:[]}});
  }
}
