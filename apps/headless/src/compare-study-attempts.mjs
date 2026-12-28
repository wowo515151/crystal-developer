import { freeze, hash, object } from '../../../packages/imports/src/json.ts';
import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { inspectStudyAttemptPackage } from './study-attempt-project.mjs';

function requireMatch(condition,code='STALE_STUDY') {
  if (!condition) throw Object.assign(Error('Study comparison unavailable.'),{code});
}

// Settlement fingerprints come from separately retained host receipts.
// Imported documents cannot supply a scheduler, a body or an authority.
async function readHistory(text, raw, signal, includeBaseline) {
  signal?.throwIfAborted();
  inspectJson(raw,{maxBytes:1024,maxDepth:3,maxNodes:12,maxArrayLength:2,maxProperties:6});
  const fields=['projectId','revision','packageSHA256','beforeSHA256','afterSHA256'];
  if (includeBaseline) fields.push('cleanSHA256');
  const {projectId,revision,packageSHA256,beforeSHA256,afterSHA256,cleanSHA256}=object(raw,fields);
  if (includeBaseline) {
    hash(cleanSHA256);
    requireMatch(cleanSHA256!==beforeSHA256 && cleanSHA256!==afterSHA256,'VALIDATION_FAILED');
  }
  for (const pin of [packageSHA256,beforeSHA256,afterSHA256]) hash(pin);
  requireMatch(beforeSHA256!==afterSHA256 && Number.isSafeInteger(revision) && revision>1 &&
    typeof projectId==='string','VALIDATION_FAILED');
  const opened=await inspectStudyAttemptPackage(text);
  signal?.throwIfAborted();
  requireMatch(opened.packageSHA256===packageSHA256 && projectId===opened.projectId && revision===opened.revision);
  function resolve(pin) {
    const matches=opened.evidence.entries.filter(entry=>
      entry.status==='integrity-checked-untrusted' && entry.record.recordedSHA256===pin);
    requireMatch(matches.length===1,'STALE_SETTLEMENT');
    const row=matches[0].record;
    requireMatch(row.projectId===projectId && row.baseRevision<revision);
    return row;
  }
  const before=resolve(beforeSHA256), after=resolve(afterSHA256);
  return {projectId,revision,packageSHA256,beforeSHA256,afterSHA256,before,after,
    clean:includeBaseline ? resolve(cleanSHA256) : null};
}

function comparePair({projectId,revision,packageSHA256,beforeSHA256,afterSHA256,before,after}) {
  requireMatch(before.baseRevision<after.baseRevision && before.binding.studyId===after.binding.studyId &&
    before.binding.attemptId!==after.binding.attemptId);
  const bindingChanges=Object.keys(before.binding).filter(name=>
    name!=='attemptId' && before.binding[name]!==after.binding[name]).sort();
  // Without an unchanged definition, equal node names have no fixed meaning.
  requireMatch(!bindingChanges.includes('definitionSHA256') && before.rows.length===after.rows.length);
  const rows=before.rows.map((original,index)=>{
    const current=after.rows[index];
    requireMatch(original.id===current.id);
    const paired=original.status==='succeeded' && current.status==='succeeded';
    return {id:current.id,prior:original,current,
      sameArtifactDigest:paired ? original.artifactSHA256===current.artifactSHA256 : null};
  });
  return freeze({schema:'typed-study-history-comparison@1',projectId,revision,packageSHA256,
    studyId:before.binding.studyId,bindingChanges,rows,
    reuseObservation:{before:reuseSummary(before),after:reuseSummary(after)},
    before:{attemptId:before.binding.attemptId,settlementSHA256:beforeSHA256,cancelled:before.cancelled},
    after:{attemptId:after.binding.attemptId,settlementSHA256:afterSHA256,cancelled:after.cancelled},
    paired:rows.filter(row=>row.sameArtifactDigest!==null).length,
    trust:'integrity-checked-untrusted',authority:'none',executed:false,resumeAllowed:false,
    physicalValidation:false,permissionStatus:'not-assessed'});
}

function reuseSummary(record) {
  if (record.version === 2) return {status:'not-recorded-legacy'};
  const observation=record.reuseObservation;
  return {status:'observed',reusedCount:observation.reused.length,
    dispatchedCount:observation.dispatched.length,inputRevised:observation.inputRevision!==null};
}

export async function compareStudyHistory(text, raw, signal) {
  return comparePair(await readHistory(text, raw, signal, false));
}

/** Review a candidate recovery against a separately pinned later run at the same settings.
 * Three receipts establish declared histories only. They cannot prove how an operator ran. */
export async function inspectStudyRecoveryParity(text, raw, signal) {
  const history=await readHistory(text,raw,signal,true);
  signal?.throwIfAborted();
  return recoveryParity(history);
}

function recoveryParity(history) {
  const {before,after,clean}=history;
  const edit=comparePair(history);
  requireMatch(before.cancelled && !clean.cancelled &&
    edit.bindingChanges.every(field=>field==='inputsSHA256'));
  requireMatch(after.baseRevision<clean.baseRevision && clean.binding.attemptId!==before.binding.attemptId &&
    clean.binding.attemptId!==after.binding.attemptId);
  for (const key of Object.keys(after.binding)) {
    if (key!=='attemptId') requireMatch(after.binding[key]===clean.binding[key]);
  }
  requireMatch(after.rows.length===clean.rows.length);
  let matching=0, different=0, incomplete=0;
  const positions=after.rows.map((row,index)=>{
    const baseline=clean.rows[index];
    requireMatch(baseline.id===row.id);
    const paired=row.status==='succeeded' && baseline.status==='succeeded';
    const outcome=!paired ? 'incomplete' : row.artifactSHA256===baseline.artifactSHA256 ? 'matching' : 'different';
    if (outcome==='matching') matching++;
    else if (outcome==='different') different++;
    else incomplete++;
    return {position:index,interruptedStatus:before.rows[index].status,recoveredStatus:row.status,
      baselineStatus:baseline.status,priorDigestMatches:edit.rows[index].sameArtifactDigest,outcome};
  });
  return freeze({schema:'typed-study-recovery-parity@1',inputChanged:edit.bindingChanges.length!==0,
    recoveredCancelled:after.cancelled,requested:positions.length,matching,different,incomplete,positions,
    reuseObservation:{interrupted:reuseSummary(before),recovered:reuseSummary(after),clean:reuseSummary(clean)},
    allArtifactsMatch:!after.cancelled && incomplete===0 && different===0,
    trust:'integrity-checked-untrusted',independentRunVerified:false,authority:'none',
    executed:false,replayPerformed:false,resumeAllowed:false,permissionStatus:'not-assessed',physicalValidation:false});
}

/** Bind a complete recovery to independently reconstructed content. Neither the
 * expected values nor the settlement pins can be supplied by the archive. */
export async function verifyStudyRecoveryArtifacts(text,raw,expected,signal) {
  inspectJson(expected,{maxDepth:4,maxNodes:64,maxProperties:3,maxArrayLength:16,maxBytes:4096});
  const {definitionSHA256,inputsSHA256,artifacts}=object(expected,['definitionSHA256','inputsSHA256','artifacts']);
  hash(definitionSHA256);
  hash(inputsSHA256);
  requireMatch(Array.isArray(artifacts) && artifacts.length>0,'VALIDATION_FAILED');
  const pins=artifacts.map(item=>{
    const {id,sha256}=object(item,['id','sha256']);
    hash(sha256);
    return {id,sha256};
  });
  const history=await readHistory(text,raw,signal,true);
  signal?.throwIfAborted();
  const report=recoveryParity(history);
  requireMatch(!report.inputChanged && report.allArtifactsMatch &&
    history.after.binding.definitionSHA256===definitionSHA256 &&
    history.after.binding.inputsSHA256===inputsSHA256 && pins.length===report.requested,'STALE_SETTLEMENT');
  for (const [index,pin] of pins.entries()) {
    const row=history.after.rows[index];
    requireMatch(row.id===pin.id && row.artifactSHA256===pin.sha256 &&
      report.positions[index].priorDigestMatches!==false,'STALE_SETTLEMENT');
  }
  return report;
}
