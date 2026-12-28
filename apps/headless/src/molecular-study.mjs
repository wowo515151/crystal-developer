import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { canonical, freeze, object } from '../../../packages/imports/src/json.ts';
import { sha256Text } from '../../../packages/chains/src/sha256.ts';
import { runCheckpointedStudy } from '../../../packages/chains/src/study-checkpoint.mjs';
import { planMolecularCompatibility, retainedMolecularSample } from '../../../packages/chains/src/molecular-compatibility.mjs';

import { verifyStudyRecoveryArtifacts } from './compare-study-attempts.mjs';

const definition=freeze({id:'MolecularReview',schemaVersion:2,nodes:[
  {id:'Inventory',operator:'MolecularInventory@1',parameters:{},bindings:[{port:'cohort',input:'selection'}]},
  {id:'Coverage',operator:'MolecularCoverage@1',parameters:{},bindings:[{port:'inventory',node:'Inventory',output:'result'}]}
],outputs:['Inventory','Coverage'],limits:{maxNodes:2,concurrency:1,timeoutMs:5000,runTimeoutMs:15000,
  maxArtifactBytes:262144,maxTotalArtifactBytes:524288,maxArtifactDepth:18}});

function capture(raw) {
  inspectJson(raw,{maxDepth:5,maxNodes:96,maxProperties:2,maxArrayLength:16,maxBytes:8192});
  const {direction,requests}=object(raw,['direction','requests']);
  if(!['record-first','method-first'].includes(direction) || !Array.isArray(requests) || !requests.length)
    throw Object.assign(Error('Invalid molecular selection'),{code:'VALIDATION_FAILED'});
  const key=direction==='record-first'?'recordCid':'methodId';
  const ids=new Set();
  const rows=requests.map(item=>{
    const {requestId,[key]:selector}=object(item,['requestId',key]);
    if(typeof requestId!=='string' || !requestId || requestId.length>96 || ids.has(requestId) ||
       typeof selector!=='string' || !selector || selector.length>128)
      throw Object.assign(Error('Invalid molecular request'),{code:'VALIDATION_FAILED'});
    ids.add(requestId);
    return {requestId,[key]:selector};
  });
  return freeze({selection:{direction,requests:rows,receiptSHA256:retainedMolecularSample.sha256}});
}

// Native custody supplies the policy and checkpoint store. Imported data never
// selects an operator. Preserve every request in the parent before counting it.
export async function runMolecularStudy(receiptText,raw,owner,host,resume={},signal) {
  signal?.throwIfAborted();
  const inputs=capture(raw);
  const {authorize,publish}=host;
  const attempt={...owner};
  const prior=Object.hasOwn(resume,'text') ? {text:resume.text,custody:{...resume.custody}} : resume;
  if(typeof receiptText!=='string' || receiptText.length>1048576 ||
    await sha256Text(receiptText)!==retainedMolecularSample.sha256)
    throw Object.assign(Error('Molecular evidence unavailable'),{code:'STALE_RECEIPT'});
  const plan={definition,order:definition.nodes.map(node=>node.id),inputs,
    definitionSHA256:await sha256Text(canonical(definition)),inputsSHA256:await sha256Text(canonical(inputs))};
  return runCheckpointedStudy(plan,attempt,{
    authorize,publish,
    async invoke(node,parents,task,ports){
      const value=node.id==='Inventory'
        ? await planMolecularCompatibility(receiptText,{...ports.cohort,signal:task})
        : parents.inventory.artifact.value.accounting;
      return {value,receipt:{operator:node.operator,receiptSHA256:retainedMolecularSample.sha256}};
    }
  },prior,signal);
}

/** Inert review with a caller-retained roster. Recompute only the fixed metadata
 * predicate. Release positions and reasons only after both complete tables match. */
export async function inspectMolecularRecovery(text,pins,receiptText,raw,signal) {
  signal?.throwIfAborted();
  inspectJson(pins,{maxBytes:1024,maxDepth:3,maxNodes:12,maxArrayLength:2,maxProperties:6});
  const custody={...pins};
  const {selection}=capture(raw);
  if(typeof receiptText!=='string' || receiptText.length>1048576)
    throw Object.assign(Error('Molecular evidence unavailable'),{code:'STALE_RECEIPT'});
  const inventory=await planMolecularCompatibility(receiptText,{...selection,signal});
  signal?.throwIfAborted();
  const digest=value=>sha256Text(canonical(value));
  const parity=await verifyStudyRecoveryArtifacts(text,custody,{
    definitionSHA256:await digest(definition),inputsSHA256:await digest({selection}),
    artifacts:[{id:'Inventory',sha256:await digest(inventory)},{id:'Coverage',sha256:await digest(inventory.accounting)}]
  },signal);
  if(parity.positions[0].priorDigestMatches!==true)
    throw Object.assign(Error('Interrupted inventory missing'),{code:'STALE_SETTLEMENT'});
  const indexes=new Map(inventory.rows.map((row,index)=>[row.requestId,index]));
  const positions=inventory.rows.map((row,position)=>({
    position,pairs:(row.methods ?? row.records ?? []).map((pair,index)=>({position:index,firstFailure:pair.firstFailure})),
    duplicateOfPosition:indexes.get(row.duplicateOf) ?? null,
    disposition:row.disposition,firstFailure:row.firstFailure,
    retrieved:row.retrieved,parsed:row.parsed===true,permitted:row.permitted===true,
    identity:row.identity,dimension:row.dimension,
    eligible:row.eligible,attempted:row.attempted,completed:row.completed
  }));
  const {requested,returned,parsed,identityMatched,identityConflicts,permitted,methodEligible,
    attempted,completed,uniqueSourceRecordCount,dispositions}=inventory.accounting;
  return freeze({schema:'molecular-recovery-review@1',direction:selection.direction,
    requested,positions,uniqueSourceRecordCount,attempted,completed,
    source:{provider:inventory.evidence.source,status:inventory.evidence.status,
      sourceCommit:inventory.evidence.sourceCommit,receiptSHA256:inventory.evidence.receiptSHA256},
    requestCounts:{requested,returned,parsed,identityMatched,identityConflicts,permitted,methodEligible,
      attempted,completed,independentlyVerified:0,dispositions},
    scientificAdmission:false,trust:parity.trust,independentRunVerified:false,
    authority:'none',executed:false,resumeAllowed:false,permissionStatus:'not-assessed',physicalValidation:false});
}
