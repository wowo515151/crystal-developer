import { freeze, hash, object } from '../../../packages/imports/src/json.ts';
import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { inspectStudyAttemptPackage } from './study-attempt-project.mjs';

function requireMatch(condition,code='STALE_STUDY') {
  if (!condition) throw Object.assign(Error('Study comparison unavailable.'),{code});
}

// Settlement fingerprints come from separately retained host receipts.
// Imported documents cannot supply a scheduler, a body or an authority.
export async function compareStudyHistory(text, raw, signal) {
  signal?.throwIfAborted();
  inspectJson(raw,{maxBytes:1024,maxDepth:3,maxNodes:12,maxArrayLength:2,maxProperties:6});
  const {projectId,revision,packageSHA256,beforeSHA256,afterSHA256}=object(raw,
    ['projectId','revision','packageSHA256','beforeSHA256','afterSHA256']);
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
    before:{attemptId:before.binding.attemptId,settlementSHA256:beforeSHA256,cancelled:before.cancelled},
    after:{attemptId:after.binding.attemptId,settlementSHA256:afterSHA256,cancelled:after.cancelled},
    paired:rows.filter(row=>row.sameArtifactDigest!==null).length,
    trust:'integrity-checked-untrusted',authority:'none',executed:false,resumeAllowed:false,
    physicalValidation:false,permissionStatus:'not-assessed'});
}
