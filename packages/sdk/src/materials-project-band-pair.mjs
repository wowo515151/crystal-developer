import { inspectMaterialsProjectBands } from './materials-project-bands.mjs';
import { inspectProjectionOrder, reviewProjectionOrder, compareMappedProjections } from './materials-project-projection-order.mjs';
import { inspectJson } from '../../contracts/src/json.ts';

const limits = {maxBytes:1048576,maxDepth:14,maxNodes:50000,maxArrayLength:1024,maxProperties:64};
const errorCode = error => ['CANCELLED','RESOURCE_LIMIT','STALE_SELECTION','UNSUPPORTED_SPIN']
  .includes(error?.code) ? error.code : 'VALIDATION_FAILED';
function ownData(value,key) {
  const descriptor=Object.getOwnPropertyDescriptor(value,key);
  if(!descriptor||!('value' in descriptor)) throw Object.assign(Error(),{code:'VALIDATION_FAILED'});
  return descriptor.value;
}
function snapshotPhase(phase) {
  if(phase===null||typeof phase!=='object'||Array.isArray(phase)) throw Object.assign(Error(),{code:'VALIDATION_FAILED'});
  const failure=Object.getOwnPropertyDescriptor(phase,'readFailure');
  if(failure) {
    if(!('value' in failure)) throw Object.assign(Error(),{code:'VALIDATION_FAILED'});
    const keys=Reflect.ownKeys(phase);
    if(keys.length!==1||keys[0]!=='readFailure') throw Object.assign(Error(),{code:'VALIDATION_FAILED'});
    return {readFailure:errorCode({code:failure.value})};
  }
  inspectJson(phase,limits);
  return {snapshot:JSON.parse(JSON.stringify(phase))};
}

// Snapshot both inputs before starting any asynchronous inspection.
async function inspectPhases(phases, signal, inspect) {
  if(!Array.isArray(phases)||phases.length!==2) throw Object.assign(Error('Two phase inputs are required.'),{code:'VALIDATION_FAILED'});
  const requested=[];
  for(let index=0;index<2;index++) {
    if(signal?.aborted) { requested.push({cancelled:true}); continue; }
    try { requested.push(snapshotPhase(ownData(phases,String(index)))); }
    catch(error) { requested.push({error:errorCode(error)}); }
  }
  const results=[];
  for(const phase of requested) {
    if(signal?.aborted||phase.cancelled) { results.push({status:'unavailable',code:'CANCELLED'}); continue; }
    if(phase.error||phase.readFailure) { results.push({status:'unavailable',code:phase.error||phase.readFailure}); continue; }
    try { results.push({status:'inspected',value:await inspect(phase.snapshot,signal)}); }
    catch(error) { results.push({status:'unavailable',code:signal?.aborted?'CANCELLED':errorCode(error)}); }
  }
  return results;
}

// Identity flags describe reuse only. They do not establish phase identity
// or compare physical values.
export async function inspectMaterialsProjectBandPair(phases,signal) {
  const results = await inspectPhases(phases,signal,inspectMaterialsProjectBands);
  const [a,b]=results;
  const reuse={source:null,structure:null,phaseIdentity:'not-established',physicalComparison:'not-performed'};
  if(a.status==='inspected'&&b.status==='inspected') {
    const left=a.value.identity,right=b.value.identity;
    reuse.source=left.sourceSHA256===right.sourceSHA256;
    reuse.structure=left.structureSHA256===right.structureSHA256;
  }
  return {phases:results,reuse};
}

/** Compare two reader results in their supplied frame, without converting units or aligning phases. */
export function compareInspectedBandPoints(left, right) {
  const unavailable = reason => Object.freeze({ reason, energyAgreement: null });
  if (!left || !right) return unavailable('MISSING_BRANCH');
  if (!left.matchedSourcePoint || !right.matchedSourcePoint || !left.sourcePosition || !right.sourcePosition)
    return unavailable('MISSING_SOURCE_POINT');
  for (const key of ['materialId','taskId','structureSHA256','methodSHA256','sourceSHA256']) {
    if (left.identity[key] !== right.identity[key]) return unavailable('DIFFERENT_CALCULATION');
  }
  for (const key of ['spin','bandIndex','kIndex']) {
    if (left.sourcePosition[key] !== right.sourcePosition[key]) return unavailable('DIFFERENT_OCCURRENCE');
  }
  if (left.identity.sampling !== right.identity.sampling ||
      left.identity.coordinateConvention !== right.identity.coordinateConvention ||
      left.kFractional.some((value,index) => value !== right.kFractional[index]))
    return unavailable('DIFFERENT_SAMPLING');
  if (left.identity.energyZero !== right.identity.energyZero || left.identity.energyUnit !== right.identity.energyUnit)
    return unavailable('DIFFERENT_ENERGY_REFERENCE');
  return Object.freeze({ reason: 'SAME_SUPPLIED_POINT', energyAgreement: left.energyEV === right.energyEV });
}

function compareWeights(rows,comparison) {
  if(comparison.energyAgreement===null) return null;
  const [a,b]=rows.map(row=>row.value);
  if(!a.reading.projection || !b.reading.projection) return null;
  if([a,b].some(row=>row.orderCheck==='missing-source-checks')) return {status:'missing-controls'};
  if([a,b].some(row=>row.orderCheck==='ambiguous-square')) return {status:'ambiguous-order'};
  const left=a.reading.identity.projectorDefinition,right=b.reading.identity.projectorDefinition;
  if(!left || !right) return {status:'missing-projector'};
  if(left!==right) return {status:'different-projector'};
  return compareMappedProjections(a,b);
}

/** Local two-reading trace. Do not return either raw slice, receipt, table or digest. */
export async function inspectBandPointPair(phases,signal) {
  const rows = await inspectPhases(phases,signal,async (request,active)=>{
    const reading = await inspectMaterialsProjectBands(request,active);
    return {reading,selection:reading.selection,sourceText:request.sourceText,orderCheck:reviewProjectionOrder(reading,request.sourceText)};
  });
  const [left,right] = rows.map(row=>row.value?.reading);
  const comparison=compareInspectedBandPoints(left,right);
  return {
    phases:rows.map(row=>{
      if(row.status!=='inspected') return row;
      const {reading,orderCheck}=row.value;
      const point=reading.matchedSourcePoint;
      return {status:'inspected',value:{
        orderCheck,energyEV:reading.energyEV,energyZero:reading.identity.energyZero,
        originalPoint:point ? {spin:point.spin,bandIndex:point.bandIndex,kIndex:point.kIndex} : null
      }};
    }),
    comparison,projectionAgreement:compareWeights(rows,comparison)
  };
}

// Report only order diagnostics. Do not attach the detailed sibling or reuse flags.
export async function inspectProjectionOrderPair(phases, signal) {
  return { phases:await inspectPhases(phases, signal, inspectProjectionOrder) };
}
