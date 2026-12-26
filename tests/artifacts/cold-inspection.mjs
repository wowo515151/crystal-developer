// Independent process fixture. Only the writer opens a synthetic JSON output session.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { ArtifactStore, MemoryArtifactBackend, canonicalJson } from '../../packages/artifacts/src/store.ts';
import { inspectArtifactReceipt } from '../../packages/artifacts/src/inspection-receipt.ts';
import { createNativeValidators } from '../../packages/contracts/src/native-schema-runtime.mjs';
import { artifactSource, artifactProvenance } from './fixtures.ts';

const schemas = new URL('../../packages/contracts/schemas/v1/', import.meta.url);
const validators = createNativeValidators(readdirSync(schemas).sort().map(file =>
  JSON.parse(readFileSync(new URL(file, schemas), 'utf8'))));
const sha = text => createHash('sha256').update(text).digest('hex');
const projectId='project:cold', artifactId='artifact:cold';
const request = { schema:'artifact-inspection@1', scope:'inspect', projectId, artifactId,
  methodId:artifactProvenance.methodId, methodVersion:artifactProvenance.methodVersion,
  processVersion:'cold-reader@1', source:artifactSource, inputs:{tag:'synthetic-only', position:1} };
const exact=canonicalJson(request),backend=new MemoryArtifactBackend();
// These two synthetic reference pins belong to the reviewed control, never to its input.
const recordPin='a163922a998dd6845436a274cb1e6c81f04445d439e528c997cc3ad2c760c919';
const requestPin='c6f13d4e877f8fbadef4547518b9d6c26809c239d099a110e77ed9b9e80d995c';
const [mode] = process.argv.slice(2);
assert.equal(sha(exact),requestPin);
assert.equal(request.processVersion,'cold-reader@1');
assert(process.argv.length <= 3);
const store=new ArtifactStore({projectId,backend,validators,id:()=>artifactId,
  authorizeSelection: metadata=>metadata.summary.id===artifactId && metadata.summary.runId==='run:cold' &&
    metadata.summary.status==='complete' && metadata.summary.provenance.methodId===request.methodId &&
    metadata.summary.provenance.methodVersion===request.methodVersion &&
    canonicalJson(metadata.source)===canonicalJson(artifactSource) });
const key=store.key(artifactId);
if (mode === undefined) {
  // Launch only this reviewed fixture. No user-provided executable, file name,
  // environment preloads, shell, project store or external custody directory.
  function child(role, input='') {
    assert(['write','read-a','read-b'].includes(role));
    const result=spawnSync(process.execPath,[fileURLToPath(import.meta.url),role],{
      env:{}, shell:false, windowsHide:true, input, encoding:'utf8', timeout:10000, maxBuffer:32768
    });
    if (result.error) throw result.error;
    assert.equal(result.status,0,result.stderr);
    const response=JSON.parse(result.stdout);
    assert.equal(response.mode,role);
    assert.equal(response.receipt.recordSHA256,recordPin);
    assert.equal(response.receipt.requestSHA256,requestPin);
    assert.equal(response.receipt.authority,'none');
    assert.equal(response.receipt.replayAllowed,false);
    assert.equal(response.receipt.cacheAllowed,false);
    return response;
  }
  const writer=child('write');
  assert.equal(sha(writer.record),recordPin);
  const wire=JSON.stringify(writer);
  const readers=[child('read-a',wire),child('read-b',wire)];
  assert.equal(new Set([process.pid,writer.pid,...readers.map(row=>row.pid)]).size,4);
  for(const row of readers) {
    assert.equal(row.writer,writer.pid);
    assert.deepEqual(row.receipt,writer.receipt);
    assert.equal(row.denied.length,18);
    assert.equal(new Set(row.denied).size,18);
    assert.equal(row.writesToLiveStorage,0);
  }
  console.log(JSON.stringify({schema:'artifact-inspection-control@1',node:process.version,
    parent:process.pid,writer:writer.pid,recordPin,requestPin,readers}));
} else if (mode==='write') {
  const run=store.openRun({runId:'run:cold',source:artifactSource,provenance:artifactProvenance});
  await run.outputJson({name:'synthetic inspection',value:request});
  await run.finish('succeeded');
  const selection=await store.select(artifactId);
  const record=await backend.get(key);
  assert.equal(sha(record),recordPin);
  const receipt=await inspectArtifactReceipt(store,exact,requestPin,recordPin);
  console.log(JSON.stringify({pid:process.pid,mode,record,recordPin:sha(record),requestPin:sha(exact),receipt,selection}));
} else {
  assert(['read-a','read-b'].includes(mode));
  const text=readFileSync(0,'utf8');
  assert(text.length<=32768);
  const parcel=JSON.parse(text);
  assert.notEqual(process.pid,parcel.pid);
  assert.equal(parcel.mode,'write');
  assert.equal(parcel.requestPin,requestPin);
  assert.equal(parcel.recordPin,recordPin);
  assert.equal(sha(parcel.record),recordPin);
  assert.equal(sha(exact),requestPin);
  const denied=[];
  function rejectHandle(label,value) {
    assert.throws(()=>store.inspect(value),{code:'HANDLE_INVALID'});
    denied.push(label);
  }
  rejectHandle('old-process-selection',parcel.selection);
  rejectHandle('forged-selection',{kind:parcel.selection.kind});
  rejectHandle('receipt-as-selection',parcel.receipt);
  await backend.put([{key,text:parcel.record}]);
  const inspect=(text=exact,storeForRead=store)=>inspectArtifactReceipt(storeForRead,text,requestPin,recordPin);
  const receipt=await inspect();
  assert.deepEqual(receipt,parcel.receipt);
  rejectHandle('fresh-receipt-as-selection',receipt);
  const other=new ArtifactStore({projectId,backend,validators,authorizeSelection:()=>false});
  await assert.rejects(inspect(exact,other),{code:'HANDLE_INVALID'});
  denied.push('missing-authorization');
  for(const [label,edit] of [
    ['scope',v=>delete v.scope],['version',v=>v.schema='artifact-inspection@2'],
    ['method',v=>v.methodId='other'],['method-version',v=>v.methodVersion='2'],
    ['process',v=>v.processVersion='cold-reader@2'],['source',v=>v.source.revision++],
    ['source-hash',v=>v.source.hash='1'.repeat(64)],['inputs',v=>v.inputs.position++],
    ['write-grant',v=>v.scope='write'],['project',v=>v.projectId='project:other']]){
    const stale=structuredClone(request);
    edit(stale);
    await assert.rejects(inspect(canonicalJson(stale)));
    await assert.rejects(inspectArtifactReceipt(store,canonicalJson(stale),sha(canonicalJson(stale)),recordPin));
    denied.push(label);
  }
  await assert.rejects(inspect(exact+' '));
  denied.push('text-substitution');
  const forged=JSON.parse(parcel.record);
  forged.summary.name='forged metadata';
  await backend.put([{key,text:canonicalJson(forged)}]);
  await assert.rejects(inspect(),/INSPECTION_SCOPE_MISMATCH/);
  denied.push('summary-substitution');
  const altered=JSON.parse(parcel.record);
  altered.payload.value.inputs.position++;
  altered.summary.hash=sha(canonicalJson(altered.payload));
  await backend.put([{key,text:canonicalJson(altered)}]);
  await assert.rejects(inspect());
  denied.push('rehashed-content');
  await backend.put([{key,text:parcel.record}]);
  assert.deepEqual(await inspect(),receipt);
  console.log(JSON.stringify({pid:process.pid,mode,writer:parcel.pid,receipt,denied,writesToLiveStorage:0}));
}
