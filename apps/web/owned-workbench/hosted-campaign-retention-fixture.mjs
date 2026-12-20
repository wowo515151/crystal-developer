import { inspectRetainedChainEvidence, saveRetainedChainEvidence } from '/apps/headless/src/retained-chain-evidence.js';
import { WorkbenchProjectSession } from '/apps/headless/src/project-session.js';
import { createOwnedProjectStore } from '/packages/projects/src/owned-project-contracts.js';
import { NativeIndexedDbProjectBackend } from '/packages/projects/src/native-indexeddb.js';
import { reopenCampaignProject } from '/packages/chains/src/chain-campaign-project.js';
import { canonical } from '/packages/imports/src/json.js';
import { sha256Text } from '/packages/chains/src/sha256.js';
import { MemoryProjectBackend } from '/packages/projects/src/store.js';

const check = (v,c) => { if (!v) throw Error(c); };
const el = id => document.getElementById(id);
const part = name => el('chain-campaign-panel').querySelector(`[data-part="${name}"]`);
const wait = async test => { const end = performance.now() + 15000;
  while (!test()) { check(performance.now() < end,'WAIT'); await new Promise(r => setTimeout(r,25)); } };
const rejects = async fn => { try { await fn(); return false; } catch { return true; } };
const realFetch = fetch.bind(globalThis), calls = [];
globalThis.fetch = async (url, init) => {
  const u = new URL(typeof url === 'string' ? url : url.url,location.href);
  if (u.origin === 'https://pubchem.ncbi.nlm.nih.gov') {
    const m = /^\/rest\/pug\/compound\/cid\/(11|12|13)\/SDF$/.exec(u.pathname); check(m,'PROVIDER');
    const cid=m[1], dim=u.searchParams.get('record_type'); calls.push(cid+':'+dim);
    if (cid==='13' || cid==='12' && dim==='3d') return new Response('',{status:404});
    const atoms = Array.from({length:3},(_,i) => [i,i%2,0].map(x=>x.toFixed(4).padStart(10)).join('')+' C');
    return new Response([cid,'Authored synthetic fixture '+(dim==='2d'?'2D':'3D'),'','  3  0  0  0  0  0            999 V2000',
      ...atoms,'M  END','> <PUBCHEM_COMPOUND_CID>',cid,'','$$$$',''].join('\n'),{status:200});
  }
  check(u.origin===location.origin,'EXTERNAL'); return realFetch(url,init);
};
const nonce = new URL(location.href).searchParams.get('nonce');
let report, phase='IMPORT';
try {
  await import('/apps/web/owned-workbench/entry.mjs');
  const saved = JSON.parse(sessionStorage.getItem('campaign-retention') ?? 'null');
  if (!saved) {
    await wait(() => el('chain-f-panel').querySelector('[data-part="status"]').textContent === 'Source studies loaded.');
    phase='ACQUIRE'; el('chain-a-cids').value='11,12,13'; el('chain-a-acquire').click();
    await wait(() => el('chain-a-acquire-status').textContent.startsWith('Retained 3'));
    el('chain-a-panel').querySelector('[data-part="run"]').click();
    await wait(() => el('chain-a-panel').querySelector('[data-part="status"]').textContent.startsWith('Completed '));
    phase='CREATE'; el('title').value='Acquired campaign retention'; el('create').click();
    await wait(() => el('project-state').textContent.includes('indexeddb'));
    phase='CAMPAIGN'; part('run-acquired').click();
    await wait(() => part('status').textContent.startsWith('Campaign retained.') || part('status').textContent.includes('rejected:'));
    check(part('status').textContent.startsWith('Campaign retained.'),'CAMPAIGN_RUN');
    part('save-evidence').click(); await wait(() => part('status').textContent.startsWith('Evidence retained in ') || part('status').textContent.includes('rejected:'));
    check(part('status').textContent.startsWith('Evidence retained in '),'SAVE');
    phase='EXPORT'; el('export-chain-project-text').click(); await wait(() => el('retained-project-text').value.length>0);
    const text=el('retained-project-text').value, project=JSON.parse(text);
    const record=project.revisions.at(-1).document.authoredRecords.find(r=>r.owner==='chain-campaign');
    check(record && new TextEncoder().encode(text).length<=8388608,'PROJECT_LIMIT');
    sessionStorage.setItem('campaign-retention',JSON.stringify({id:el('project-id').value,revision:project.revision,
      hash:record.sha256,projectSHA256:await sha256Text(text),calls}));
    location.reload();
  } else {
    phase='REOPEN'; el('project-id').value=saved.id; el('open').click();
    await wait(() => el('project-state').textContent.includes('revision '+saved.revision+' \u00b7 indexeddb'));
    phase='INSPECT'; const before=calls.length;
    el('inspect-chain-evidence').click(); await wait(() => el('retained-chain-select').options.length===1);
    const rows=JSON.parse(el('retained-chain-data').textContent), row=rows[0];
    check(row.owner==='chain-campaign' && row.trust==='integrity-checked-untrusted' && row.sha256===saved.hash &&
      row.binding.coverage.length===3 && row.binding.coverage.some(r=>r.status==='unavailable') &&
      row.binding.sourceScope==='acquired-finite-point-distances','BINDING');
    el('show-chain-package').click(); await wait(() => el('retained-chain-package').value.length>0);
    const record=JSON.parse(el('retained-chain-data').textContent)[0];
    const manifest=JSON.parse(el('retained-chain-package').value);
    const portable=manifest.entries.find(e=>e.id==='project').data;
    const opened=await reopenCampaignProject(portable);
    check(opened.trust==='integrity-checked-untrusted' && opened.evidence.schemaVersion===2,'INERT');
    const events=manifest.entries.find(e=>e.id==='events').data;
    check(events.length===opened.evidence.rows.length,'EVENT_COUNT');
    for (const [i,row] of opened.evidence.rows.entries()) {
      const expected=row.result ? await sha256Text(canonical(row.result)) : null;
      check(events[i].id===row.id && events[i].resultSHA256===expected,'RESULT_DIGEST');
    }
    el('retained-project-text').value=''; el('export-chain-project-text').click();
    await wait(() => el('retained-project-text').value.length>0);
    const text=el('retained-project-text').value;
    check(await sha256Text(text)===saved.projectSHA256,'PROJECT_EXPORT');
    const importedStore=createOwnedProjectStore(new MemoryProjectBackend(),{hash:sha256Text,timestamp:()=>new Date().toISOString()});
    const imported=await importedStore.import(text,'project:campaign-import',async envelope => {
      const records=envelope.revisions.at(-1).document.authoredRecords;
      const found=records.find(r=>r.owner==='chain-campaign');
      check(found && (await inspectRetainedChainEvidence(found)).trust==='integrity-checked-untrusted','PROJECT_IMPORT');
    });
    check(imported.project.id==='project:campaign-import','IMPORTED_ID');
    check(part('resume').disabled && part('save-evidence').disabled,'NO_AUTHORITY');
    const bad=structuredClone(record); bad.binding.methodBundleSHA256='0'.repeat(64);
    const {sha256,...body}=bad; bad.sha256=await sha256Text(canonical(body));
    check(await rejects(()=>inspectRetainedChainEvidence(bad)),'RESEALED');
    check(calls.length===before,'NO_FETCH');
    sessionStorage.removeItem('campaign-retention');
    report={ok:true,owner:row.owner,trust:row.trust,coverage:row.binding.coverage.map(r=>r.status),
      hash:row.sha256,projectSHA256:saved.projectSHA256,providerCalls:saved.calls,resealedRejected:true,inertFetchCount:0,
      projectImported:true,resultDigestBound:true,importedResume:false,scientificAdmission:false};
  }
} catch (error) { report={ok:false,phase,code:String(error.message).slice(0,96)}; }
if (report) await realFetch('/__campaign_retention_result',{method:'POST',headers:{'Content-Type':'application/json','X-Fixture-Nonce':nonce},body:JSON.stringify(report)});
