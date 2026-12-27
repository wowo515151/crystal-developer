import { inspectMaterialsProjectBands } from './materials-project-bands.mjs';
import { inspectJson } from '../../contracts/src/json.ts';

const errorCode = error => ['CANCELLED','RESOURCE_LIMIT','STALE_SELECTION','UNSUPPORTED_SPIN']
  .includes(error?.code) ? error.code : 'VALIDATION_FAILED';

function ownData(value, key) {
  const descriptor = Object.getOwnPropertyDescriptor(value, key);
  if (!descriptor || !('value' in descriptor)) throw Object.assign(Error(), {code:'VALIDATION_FAILED'});
  return descriptor.value;
}
function snapshotJson(value) {
  inspectJson(value, {maxBytes:1048576,maxDepth:14,maxNodes:50000,maxArrayLength:1024,maxProperties:64});
  if (value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return Array.from({length:value.length},(_,i)=>snapshotJson(ownData(value,String(i))));
  const copy=Object.create(null);
  for (const key of Reflect.ownKeys(value)) {
    if (typeof key !== 'string') throw Object.assign(Error(), {code:'VALIDATION_FAILED'});
    copy[key]=snapshotJson(ownData(value,key));
  }
  return copy;
}
function snapshotPhase(phase) {
  if (phase === null || typeof phase !== 'object' || Array.isArray(phase)) throw Object.assign(Error(), {code:'VALIDATION_FAILED'});
  const sourceText=ownData(phase,'sourceText');
  if (typeof sourceText !== 'string' || Buffer.byteLength(sourceText,'utf8')>1048576) throw Object.assign(Error(), {code:'RESOURCE_LIMIT'});
  const expected=snapshotJson(ownData(phase,'expected'));
  const selection=snapshotJson(ownData(phase,'selection'));
  const failureDescriptor=Object.getOwnPropertyDescriptor(phase,'readFailure');
  if (failureDescriptor && !('value' in failureDescriptor)) throw Object.assign(Error(), {code:'VALIDATION_FAILED'});
  const readFailure=failureDescriptor?.value;
  if (readFailure !== undefined && !['VALIDATION_FAILED','RESOURCE_LIMIT','STALE_SELECTION','UNSUPPORTED_SPIN'].includes(readFailure)) throw Object.assign(Error(),{code:'VALIDATION_FAILED'});
  return {snapshot:{sourceText,expected,selection},readFailure};
}

export async function inspectMaterialsProjectBandPair(phases, signal) {
  if (!Array.isArray(phases) || phases.length !== 2) throw Object.assign(Error('Two phase inputs are required.'), {code:'VALIDATION_FAILED'});
  const results=[];
  // Snapshot both array slots and all nested request data before the first await.
  // Descriptors avoid invoking getters, including on a malformed sibling.
  const requested=[];
  for (let index=0; index<2; index++) {
    if (signal?.aborted) { requested.push({cancelled:true}); continue; }
    try { requested.push(snapshotPhase(ownData(phases,String(index)))); }
    catch(error) { requested.push({error:errorCode(error)}); }
  }
  for (const phase of requested) {
    if (signal?.aborted || phase.cancelled) { results.push({status:'unavailable',code:'CANCELLED'}); continue; }
    if (phase.error) { results.push({status:'unavailable',code:phase.error}); continue; }
    if (phase.readFailure) { results.push({status:'unavailable',code:phase.readFailure}); continue; }
    try { results.push({status:'inspected',value:await inspectMaterialsProjectBands(phase.snapshot,signal)}); }
    catch(error) { results.push({status:'unavailable',code:signal?.aborted?'CANCELLED':errorCode(error)}); }
  }
  const [a,b]=results;const reuse={source:null,structure:null,phaseIdentity:'not-established',physicalComparison:'not-performed'};
  if(a.status==='inspected'&&b.status==='inspected'){reuse.source=a.value.identity.sourceSHA256===b.value.identity.sourceSHA256;reuse.structure=a.value.identity.structureSHA256===b.value.identity.structureSHA256;}
  return {phases:results,reuse};
}
