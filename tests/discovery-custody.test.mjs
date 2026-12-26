import test from 'node:test';
import assert from 'node:assert/strict';
import { canonical } from '../packages/imports/src/json.ts';
import { sha256Text } from '../packages/chains/src/sha256.ts';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../packages/projects/src/store.ts';
import { sealResearchPackage } from '../packages/projects/src/research-package.ts';
import { inspectDiscoveryPackageCustody } from '../packages/sdk/src/discovery-custody.ts';

const sha = value => sha256Text(canonical(value));
const stamp = () => '2026-12-26T05:00:00Z';
const format = 'generated-discovery-source-inventory@1';
const path = 'apps/headless/src/project-session.ts';
const archived = { format, files: { [path]:'a'.repeat(64), 'packages/fixture.ts':'b'.repeat(64) } };
const next = { format, files: { [path]:'c'.repeat(64), 'packages/new.ts':'d'.repeat(64) } };
const projectId = 'project:cold';
async function fixture(duplicate = false) {
  const declaration = { format, manifest: archived, sha256: await sha(archived),
    runtime:{id:'node',version:'v0.0.0',engineVersion:'fixture',binaryIdentity:'unavailable'} };
  const request = { entries: [{ id: 'inert' }] };
  const campaign = { method:'generated-discovery-campaign@1', request, requestSHA256: await sha(request), rows:[] };
  const body = { kind:'generated-discovery-evidence',version:1,projectId,baseRevision:1,executionKind:'native',
    compiler:null,dependencies:{source:declaration,externalBodies:'not-embedded'},parent:null,
    evidence:{...campaign,evidenceSHA256:await sha(campaign)} };
  const record = {...body,sha256:await sha(body)};
  const doc = {source:{documentId:'document:discovery',revision:1,source:'// inert',hash:await sha256Text('// inert')},
    input:{revision:1,schemaId:'urn:crystal:v1:JsonRecord',schemaVersion:'1',schemaHash:ownedProjectSchemaPins.JsonRecord,
      inputs:{},hash:await sha256Text('{}')},packs:[],priceOverrides:{},authoredRecords:[],preferences:{}};
  const store=createOwnedProjectStore(new MemoryProjectBackend(),{hash:sha256Text,timestamp:stamp});
  await store.create(projectId,'Control',doc);
  await store.save(projectId,1,{...doc,authoredRecords:[record]});
  const resealed=structuredClone(body);
  resealed.dependencies.source.manifest=next;
  resealed.dependencies.source.sha256=await sha(next);
  await store.save(projectId,2,{...doc,authoredRecords:[record,{...resealed,sha256:await sha(resealed)},
    {...record,version:2,rightsGranted:true,scientificPayload:'HIDDEN'}]});
  await store.save(projectId,3,doc);
  const bytes=await store.export(projectId);
  const entry=(id,kind,path,data)=>({id:'entry:'+id,kind,path,data,required:true,availability:'included'});
  return (await sealResearchPackage({ packageId:'generated-discovery-project-package',createdAt:stamp(),
    producer:{id:'owned-workbench',version:'1'},completeness:{requestedState:'complete',dependencyInventory:'complete',reasons:[]},
    replayCompatibility:{state:'requires-dependencies'},dependencies:[],entries:[
      entry('native-project','evidence','project/native-project.json.txt',duplicate ? bytes.replace('{','{\"schema\":2,') : bytes),
      entry('source-snapshot','source','source/current-snapshot.json.txt',JSON.stringify(doc.source)),
      entry('input-snapshot','inputs','inputs/current-snapshot.json.txt',JSON.stringify(doc.input)),
      entry('events','events','events/session-log.json',{inert:true}),
    ]},sha256Text)).text;
}

test('native package reader retains unselected history and separates declarations from raw observations',async()=>{
  const text=await fixture();
  const comparison={schema:'discovery-source-observation@1',archiveSHA256:await sha256Text(text),
    recordedSessionSHA256:'1'.repeat(64),currentSessionSHA256:'2'.repeat(64),current:next,
    rawFiles:{[path]:'f'.repeat(64)},projectedFiles:{[path]:next.files[path]}};
  const report=await inspectDiscoveryPackageCustody(text,JSON.stringify(comparison));
  assert.equal(report.revisionCount,4);
  assert.deepEqual(report.rows.map(row=>[row.revision,row.index]),[[2,0],[3,0],[3,1],[3,2]]);
  const [old,copy,resealed,malformed]=report.rows;
  assert.equal(old.recordSHA256,copy.recordSHA256);
  assert.notEqual(old.recordSHA256,resealed.recordSHA256);
  assert.equal(old.requestSHA256,resealed.requestSHA256);
  assert(old.comparison.reasons.includes('source-version-changed'));
  assert.equal(old.comparison.custody,'caller-pin-matched');
  assert.equal(old.comparison.selectionSession,'changed');
  assert.deepEqual(old.comparison.members[0].issues,['declaration-drift','archive-raw-mismatch',
    'current-raw-mismatch','projection-only-match','project-session-drift']);
  assert(old.comparison.members.some(row=>row.issues.includes('raw-member-missing')));
  assert(malformed.reasons.includes('unsupported-record'));
  assert(malformed.reasons.includes('record-digest-mismatch'));
  assert.equal(old.requestComparison,'current-request-missing');
  const drift=await inspectDiscoveryPackageCustody(text,JSON.stringify({...comparison,currentRequestSHA256:'8'.repeat(64)}));
  assert.equal(drift.rows[0].requestComparison,'changed');
  const same=await inspectDiscoveryPackageCustody(text,JSON.stringify({...comparison,currentRequestSHA256:old.requestSHA256}));
  assert.equal(same.rows[0].requestComparison,'declared-same');
  assert.equal(same.rows[0].comparison.cacheReuseAllowed,false);
  assert.equal(report.authority,'none');
  assert(!JSON.stringify(report).includes('HIDDEN'));
  assert(report.rows.every(row=>!row.comparison.resumeAllowed && !row.comparison.rightsGranted &&
    !row.comparison.cacheReuseAllowed && Object.isFrozen(row.comparison.members)));
  const swapped=await inspectDiscoveryPackageCustody(text+' ',JSON.stringify(comparison));
  assert.equal(swapped.rows[0].comparison.custody,'caller-pin-mismatch');
  const absent=await inspectDiscoveryPackageCustody(text);
  assert.equal(absent.rows[0].comparison.custody,'missing');
  await assert.rejects(inspectDiscoveryPackageCustody(text,JSON.stringify({...comparison,approved:true})));
  await assert.rejects(inspectDiscoveryPackageCustody(text,JSON.stringify(comparison).replace('{','{"schema":"stale",')));
  await assert.rejects(inspectDiscoveryPackageCustody(text,JSON.stringify({...comparison,current:{...next,format:'unknown'}})));
  await assert.rejects(inspectDiscoveryPackageCustody(text,JSON.stringify({...comparison,rawFiles:{'packages/../bad.ts':'a'.repeat(64)}})));
  await assert.rejects(inspectDiscoveryPackageCustody(text.replace('HIDDEN','EDITED')));
});

test('duplicate native discriminators are rejected even inside a newly sealed envelope', async()=>{
  const duplicate = await fixture(true);
  await assert.rejects(inspectDiscoveryPackageCustody(duplicate));
});
