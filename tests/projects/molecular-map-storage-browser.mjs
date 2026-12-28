import { NativeIndexedDbProjectBackend } from '../../packages/projects/src/native-indexeddb.ts';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../../packages/projects/src/owned-project-contracts.ts';
import { WorkbenchProjectSession } from '../../apps/headless/src/project-session.ts';
import { sha256Text } from '../../packages/chains/src/sha256.ts';
import { prepareMolecularMapReview } from '../../packages/sdk/src/molecular-atom-map.mjs';
import { saveMolecularMapReview, readMolecularMapReview, inspectMolecularMapPackage, exportMolecularMapPackage }
  from '../../apps/headless/src/molecular-atom-map-project.mjs';

// Isolated first-party fixture. Only a synthetic two-site proposal and its
// receipt enter the test origin. Never open or enumerate end-user databases.
const projectId='project:map-reload';
const key='map-storage-check-v1';
function check(ok,reason){ if(!ok)throw Error(reason); }
async function fixture(){
  const label=atomicNumber=>({atomicNumber,isotopeMassNumber:null,formalCharge:0,stereo:'none'});
  async function sample(recordId,atomNumbers){
    const recordSHA256=await sha256Text(recordId);
    return {source:'synthetic-control',recordId,recordSHA256,atomNumbers,atomLabels:atomNumbers.map(label),
      bonds:[{a:0,b:1,order:1,stereo:'none'}],missingFields:[],
      coordinates:{kind:'source-record',recordSHA256,unit:'angstrom',atomOrder:'record-order',values:[[0,0,0],[1.21,0,0]]}};
  }
  return {schema:'molecular-atom-map-selection@2',
    reference:await sample('fixture-left',[6,8]),candidate:await sample('fixture-right',[8,6]),
    mappingCandidates:[[1,0]],mappingEnumeration:{state:'complete',evidenceSHA256:await sha256Text('fixture only')}};
}

async function open(name,create,factory,operation) {
  check(/^crystal-project-test-map-[a-f0-9-]{36}$/.test(name),'DATABASE_NAME');
  const backend=new NativeIndexedDbProjectBackend(name,factory);
  try {
    const store=createOwnedProjectStore(backend,{hash:sha256Text,timestamp:()=>new Date().toISOString()});
    if(!create)await store.open(projectId);
    const session=await WorkbenchProjectSession.open(store,projectId,'Synthetic molecular map',{
      source:{documentId:'document:inventory',revision:1,source:'',hash:await sha256Text('')},
      input:{revision:1,schemaId:'urn:crystal:v1:JsonRecord',schemaVersion:'1',
        schemaHash:ownedProjectSchemaPins.JsonRecord,inputs:{},hash:await sha256Text('{}')},
      packs:[],priceOverrides:{},authoredRecords:[],preferences:{}
    });
    return await operation(session);
  } finally {
    await backend.close();
  }
}

export async function saveStorageControl(factory){
  const name='crystal-project-test-map-'+crypto.randomUUID();
  const selection=await fixture();
  const {reviewSHA256,artifact}=await prepareMolecularMapReview(selection);
  check(artifact && reviewSHA256,'NO_PROJECTION');
  const pins=await open(name,true,factory,async session=>{
    const saved=await saveMolecularMapReview(session,selection,artifact,{projectId,revision:1,reviewSHA256},()=>true);
    check(saved.accepted==='durable' && saved.selection==='current' && saved.revision===2,'WRITE_NOT_CONFIRMED');
    return {projectId,revision:saved.revision,reviewSHA256,recordSHA256:saved.recordSHA256};
  });
  return JSON.stringify({name,pins});
}

export async function reopenStorageControl(factory,saved){
  const {name,pins}=JSON.parse(saved);
  const selection=await fixture();
  return open(name,false,factory,async session=>{
    const checked=await readMolecularMapReview(session,selection,pins,()=>true);
    check(checked.durability==='indexeddb' && !checked.unsaved && !checked.portableCopyRequired,'WRONG_DURABILITY');
    check(checked.artifact.mapping.join(',')==='1,0' && checked.executed===false &&
      checked.automaticSelection===false && checked.scientificAdmission===false,'WRONG_REVIEW');

    const changed=structuredClone(selection);
    changed.reference.coordinates.values[0][0]+=0.125;
    let code;
    try { await readMolecularMapReview(session,changed,pins,()=>true); } catch(error){ code=error.code; }
    check(code==='STALE_ATOM_MAP_REVIEW','CHANGED_INPUT_ACCEPTED');

    const actions=[];
    const pack=await exportMolecularMapPackage(session,selection,pins,()=>true,event=>{
      actions.push(event.action);
      return event.scope==='whole-project';
    });
    check(actions.join(',')==='prepare,release','INCOMPLETE_PERMISSION_CHECK');
    const review=await inspectMolecularMapPackage(pack.text,selection,pack.pins);
    check(!review.imported && !review.resumeAllowed && review.authority==='none' &&
      review.reviewSHA256===pins.reviewSHA256 && review.recordSHA256===pins.recordSHA256,'PACKAGE_MISMATCH');
    return Object.freeze({revision:checked.revision,durability:checked.durability,checkedAtoms:checked.artifact.mapping.length,
      staleRejected:true,archiveVerified:true,executed:review.executed});
  });
}

if(typeof document!=='undefined'){
  const status=document.querySelector('[role="status"]');
  const button=document.querySelector('button');
  const results=document.querySelector('ol');
  function report(message){
    const item=document.createElement('li');
    item.textContent=message;
    results.append(item);
  }

  let previous;
  try {
    previous=sessionStorage.getItem(key);
    button.disabled=false;
  } catch {
    status.textContent='Withheld · Browser tab storage unavailable';
  }
  button.textContent=previous?'Reopen saved review':'Save test review';
  button.addEventListener('click',async()=>{
    if(button.textContent==='Reload and reopen'){location.reload();return;}
    button.disabled=true;
    results.replaceChildren();
    status.textContent='Checking local project storage…';
    try {
      if(previous){
        const result=await reopenStorageControl(window.indexedDB,previous);
        report('IndexedDB read back revision '+result.revision+' after reload. The two atoms retain their reversed order.');
        report('Changed coordinates rejected.');
        report('Sealed project verified in memory with no import or execution authority.');
        report('Reader closed. The test database contains synthetic data only.');
        status.textContent='Passed · Stored review reopened and verified';
        button.textContent='Check again';
      } else {
        const saved=await saveStorageControl(window.indexedDB);
        sessionStorage.setItem(key,saved);
        report('Revision 2 committed through native IndexedDB.');
        report('Writer closed. Only the database name and caller pins remain in tab storage.');
        status.textContent='Saved. Reload this page to inspect the stored proposal in a new session.';
        button.textContent='Reload and reopen';
      }
      button.disabled=false;
    } catch(error) {
      const code=String(error?.code ?? error?.message ?? '');
      status.textContent='Withheld · '+(/^[A-Z_]{3,56}$/.test(code)?code:'STORAGE_CHECK_FAILED');
    }
  });
}
