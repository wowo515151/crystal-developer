import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createOwnedProjectStore } from '../../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../../packages/projects/src/store.ts';
import { assertProjectImportCompatible } from '../../apps/headless/src/project-import-compat.ts';
const hash=async text=>createHash('sha256').update(text,'utf8').digest('hex');
test('startup import rejects an oversized named scenario before committing',async()=>{
  const services={hash,timestamp:()=> '2026-12-17T00:00:00.000Z'};
  const schemaHash=await hash('host-supplied schema identity');
  const sourceText='// Inert portable project; no execution.';
  const make=async count=>{
    const inputs={costScenarios:{baseline:Object.fromEntries(Array.from({length:count},(_,i)=>['field'+i,i]))}};
    return {source:{documentId:'document:portable',revision:1,source:sourceText,hash:await hash(sourceText)},
      input:{revision:1,schemaId:'inputs:r1-cost-scenarios',schemaVersion:'1.0.0',schemaHash,inputs,hash:await hash(JSON.stringify(inputs))},
      packs:[],priceOverrides:{},authoredRecords:[],preferences:{}};
  };
  const host=await make(1), valid=await make(128), oversized=await make(129);
  const origin=createOwnedProjectStore(new MemoryProjectBackend(),services);
  await origin.create('project:valid','Valid structural draft',valid);
  await origin.create('project:oversized','Oversized structural draft',oversized);
  const target=createOwnedProjectStore(new MemoryProjectBackend(),services);
  const signal=new AbortController().signal;
  const compatible=project=>assertProjectImportCompatible(project,host.packs,host.input,signal);
  await assert.rejects(target.import(await origin.export('project:oversized'),'project:rejected',compatible),
    {code:'DEPENDENCY_UNAVAILABLE'});
  await assert.rejects(target.open('project:rejected'),{code:'NOT_FOUND'});
  const imported=await target.import(await origin.export('project:valid'),'project:accepted',compatible);
  assert.deepEqual(imported.project.revisions[0].document,valid);
  assert.deepEqual((await target.open('project:accepted')).project,imported.project);
  const cancelled=new AbortController(); cancelled.abort();
  await assert.rejects(target.import(await origin.export('project:valid'),'project:cancelled',
    p=>assertProjectImportCompatible(p,host.packs,host.input,cancelled.signal)),{code:'CANCELLED'});
  await assert.rejects(target.open('project:cancelled'),{code:'NOT_FOUND'});
});

