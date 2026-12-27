import { inspectMaterialsProjectBands } from './materials-project-bands.mjs';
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

// Inspect two supplied phases independently. A failure in one phase never
// erases a successful sibling. Identity flags describe reuse only; they do
// not establish phase identity or compare physical values.
export async function inspectMaterialsProjectBandPair(phases,signal) {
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
    try { results.push({status:'inspected',value:await inspectMaterialsProjectBands(phase.snapshot,signal)}); }
    catch(error) { results.push({status:'unavailable',code:signal?.aborted?'CANCELLED':errorCode(error)}); }
  }
  const [a,b]=results;
  const reuse={source:null,structure:null,phaseIdentity:'not-established',physicalComparison:'not-performed'};
  if(a.status==='inspected'&&b.status==='inspected') {
    const left=a.value.identity,right=b.value.identity;
    reuse.source=left.sourceSHA256===right.sourceSHA256;
    reuse.structure=left.structureSHA256===right.structureSHA256;
  }
  return {phases:results,reuse};
}
