import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { canonical, freeze, hash, id, object } from '../../../packages/imports/src/json.ts';
import { sha256Text } from '../../../packages/chains/src/sha256.ts';
import { reopenMolecularMapReview } from '../../../packages/sdk/src/molecular-atom-map.mjs';
import { createOwnedProjectStore } from '../../../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../../../packages/projects/src/store.ts';
import { createProjectResearchPackage, inspectProjectResearchPackageArtifacts } from './project-research-package.ts';

const kind='molecular-map-review-record@1';
function requireReview(ok,code='STALE_ATOM_MAP_REVIEW'){
  if(!ok) throw Object.assign(Error('Molecular map evidence unavailable.'),{code});
}
function custody(raw) {
  inspectJson(raw,{maxBytes:1024,maxDepth:2,maxNodes:10,maxProperties:6});
  const {projectId,revision,reviewSHA256}=raw;
  id(projectId);
  hash(reviewSHA256);
  requireReview(Number.isSafeInteger(revision) && revision>0,'VALIDATION_FAILED');
  return {projectId,revision,reviewSHA256};
}
function claims(rows,pin){
  return rows.filter(row=>row?.kind===kind && row.reviewSHA256===pin);
}
function captureSelection(selection){
  inspectJson(selection,{maxDepth:8,maxArrayLength:4096,maxProperties:12,maxNodes:52000,maxBytes:1048576});
  return JSON.parse(canonical(selection));
}
const fingerprint=body=>sha256Text(canonical(body));

/** Save only a review that matches separately held evidence and the selected
 * project revision. A superseded acknowledgement still represents a write. */
export async function saveMolecularMapReview(session,selection,artifact,raw,isSelected) {
  const {projectId,revision,reviewSHA256}=custody(raw);
  object(raw,['projectId','revision','reviewSHA256']);
  const current=()=>isSelected()===true && session.state.project.id===projectId &&
    session.state.project.revision===revision;
  requireReview(current(),'REVISION_CONFLICT');
  const checked=await reopenMolecularMapReview(selection,artifact,reviewSHA256);
  requireReview(current(),'REVISION_CONFLICT');
  const rows=session.document.authoredRecords;
  requireReview(rows.filter(row=>row?.kind===kind).length<32,'RESOURCE_LIMIT');
  requireReview(session.state.project.revisions.every(entry=>!claims(entry.document.authoredRecords,reviewSHA256).length),'DUPLICATE');
  const body={kind,projectId,baseRevision:revision,reviewSHA256,artifact:checked.artifact};
  const record={...body,sha256:await fingerprint(body)};
  requireReview(current(),'REVISION_CONFLICT');
  const saved=await session.appendAuthoredRecords(revision,[record],current);
  const project=saved.state.project;
  const matches=claims(project.revisions.at(-1).document.authoredRecords,reviewSHA256);
  requireReview(project.id===projectId && project.revision===revision+1 && matches.length===1 &&
    canonical(matches[0])===canonical(record),'DATA_CORRUPT');
  return freeze({projectId,revision:project.revision,reviewSHA256,recordSHA256:record.sha256,
    accepted:saved.accepted,selection:saved.selection,executed:false,authority:'none'});
}

/** Inspect a sealed native package without importing it. The caller supplies
 * the review, record and package pins from outside the package itself. */
export async function inspectMolecularMapPackage(text,selection,raw,signal) {
  signal?.throwIfAborted();
  const {projectId,revision,reviewSHA256}=custody(raw);
  const {recordSHA256,packageSHA256}=object(raw,['projectId','revision','reviewSHA256','recordSHA256','packageSHA256']);
  hash(recordSHA256);
  hash(packageSHA256);
  // Snapshot the current graph before package validation yields.
  const captured=captureSelection(selection);
  const store=createOwnedProjectStore(new MemoryProjectBackend(),{hash:sha256Text,timestamp:()=>new Date().toISOString()});
  const opened=await inspectProjectResearchPackageArtifacts(text,store.services,sha256Text);
  signal?.throwIfAborted();
  requireReview(opened.manifest.integrity.sha256===packageSHA256,'STALE_PROJECT');
  const review=await verifyHistory(opened.original,captured,{projectId,revision,reviewSHA256,recordSHA256},signal);
  return freeze({...review,packageSHA256});
}

// The shared store may finish an already submitted read. Stop this caller
// immediately on cancellation without closing the database for other views.
async function openForReview(store,projectId,signal) {
  if(!signal) return store.open(projectId);
  signal.throwIfAborted();
  let onAbort;
  const cancelled=new Promise((_,reject)=>{
    onAbort=()=>reject(signal.reason);
    signal.addEventListener('abort',onAbort,{once:true});
  });
  try {
    return await Promise.race([store.open(projectId),cancelled]);
  } finally {
    signal.removeEventListener('abort',onAbort);
  }
}

/** Inspect the saved project without serializing other project content. A
 * freshly opened backend snapshot must still describe the selected revision. */
export async function readMolecularMapReview(session,selection,raw,isSelected,signal) {
  signal?.throwIfAborted();
  const {projectId,revision,reviewSHA256}=custody(raw);
  const {recordSHA256}=object(raw,['projectId','revision','reviewSHA256','recordSHA256']);
  hash(recordSHA256);
  const captured=captureSelection(selection);
  const selected=session.state.project;
  function current(){
    signal?.throwIfAborted();
    requireReview(isSelected()===true && session.state.project===selected &&
      selected.id===projectId && selected.revision===revision,'STALE_PROJECT');
  }
  current();
  const opened=await openForReview(session.store,projectId,signal);
  current();
  const saved=opened.project;
  requireReview(saved.id===projectId && saved.revision===revision &&
    saved.revisions.length===selected.revisions.length && saved.revisions.every((entry,index)=>
      entry.revision===selected.revisions[index].revision && entry.hash===selected.revisions[index].hash),'STALE_PROJECT');
  const review=await verifyHistory(saved,captured,{projectId,revision,reviewSHA256,recordSHA256},signal);
  current();
  return freeze({...review,durability:opened.durability,unsaved:opened.unsaved,
    portableCopyRequired:opened.unsaved || opened.durability==='memory'});
}

async function verifyHistory(project,captured,{projectId,revision,reviewSHA256,recordSHA256},signal) {
  const history=project.revisions, latest=history.at(-1);
  requireReview(project.id===projectId && project.revision===revision && latest?.revision===revision,'STALE_PROJECT');
  const rows=claims(latest.document.authoredRecords,reviewSHA256);
  requireReview(rows.length===1);
  const row=object(rows[0],['kind','projectId','baseRevision','reviewSHA256','artifact','sha256']);
  const {sha256,...body}=row;
  requireReview(row.projectId===projectId && Number.isSafeInteger(row.baseRevision) && row.baseRevision>=1 &&
    row.baseRevision<revision && sha256===recordSHA256 && await fingerprint(body)===recordSHA256);
  const base=history.find(item=>item.revision===row.baseRevision);
  const written=history.find(item=>item.revision===row.baseRevision+1);
  requireReview(base && written && !claims(base.document.authoredRecords,reviewSHA256).length);
  requireReview(canonical(written.document.authoredRecords)===canonical([...base.document.authoredRecords,row]));
  // Reject a removed and reinserted receipt, even if its current digest is
  // unchanged and the later package is well formed.
  const expected=canonical(row);
  let next=row.baseRevision+1;
  for(const entry of history){
    const retained=claims(entry.document.authoredRecords,reviewSHA256);
    if(entry.revision<=row.baseRevision) requireReview(retained.length===0);
    else {
      requireReview(entry.revision===next && retained.length===1 && canonical(retained[0])===expected);
      next++;
    }
  }
  const report=await reopenMolecularMapReview(captured,row.artifact,reviewSHA256,signal);
  signal?.throwIfAborted();
  return freeze({...report,projectId,revision,recordSHA256,imported:false,
    resumeAllowed:false,permissionStatus:'not-assessed'});
}

/** Reuse native whole-project sealing. Authorization is live and scoped to
 * this exact release. Never infer export rights from a saved review. */
export async function exportMolecularMapPackage(session,selection,raw,isSelected,allowExport,signal) {
  signal?.throwIfAborted();
  const {projectId,revision,reviewSHA256}=custody(raw);
  const {recordSHA256}=object(raw,['projectId','revision','reviewSHA256','recordSHA256']);
  hash(recordSHA256);
  const captured=captureSelection(selection);
  function current(){
    signal?.throwIfAborted();
    requireReview(isSelected()===true && session.state.project.id===projectId &&
      session.state.project.revision===revision,'STALE_PROJECT');
  }
  function permit(action,packageSHA256){
    current();
    requireReview(typeof allowExport==='function' && allowExport(freeze({
      action,scope:'whole-project',projectId,revision,packageSHA256
    }))===true,'PERMISSION_DENIED');
    current();
  }
  permit('prepare',null);
  const pack=await createProjectResearchPackage(session.store,projectId,{
    packageId:'molecular-map-review-v1',createdAt:new Date().toISOString(),
    producer:{id:'owned-workbench',version:'1'},dependencyInventory:'unknown'
  },sha256Text);
  current();
  const packageSHA256=pack.manifest.integrity.sha256;
  const pins={projectId,revision,reviewSHA256,recordSHA256,packageSHA256};
  const report=await inspectMolecularMapPackage(pack.text,captured,pins,signal);
  permit('release',packageSHA256);
  return freeze({text:pack.text,pins,report,permissionStatus:'allowed-for-this-export'});
}
