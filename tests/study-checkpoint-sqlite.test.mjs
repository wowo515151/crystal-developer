import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { canonical } from '../packages/imports/src/json.ts';
import { runCheckpointedStudy } from '../packages/chains/src/study-checkpoint.mjs';
import { studyCheckpointSlot } from '../packages/projects/src/study-checkpoint-sqlite.mjs';
import { guardedStudySlot } from '../packages/projects/src/study-receipt-sqlite.mjs';

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const source = readFileSync(new URL('../apps/web/public/data-packs/packs/real_v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955/structures/structures_000_bb9b5e88b383c3fc.json', import.meta.url));
const sourceSHA256 = sha(source);
assert.equal(sourceSHA256, 'bb9b5e88b383c3fc3dbf77713ec12a29ada764d2484dc906c855097cb81c1dd1');
const crystal = JSON.parse(source).find(cell => cell.id.endsWith(':JVASP-1002:structure'));
const inputs = { selection: crystal.id };
const node = (id, parents) => ({ id, operator: id+'@1', parameters: {},
  bindings: parents.length ? parents.map(node => ({ node, port: node, output:'result' }))
    : [{ port:'selection', input:'selection' }] });
const definition = { id:'Inventory', schemaVersion:2, nodes:[node('Cell',[]),node('Sites',['Cell']),
  node('Periodic',['Cell']),node('Summary',['Sites','Periodic'])], outputs:['Summary','Sites'],
  limits:{maxNodes:4, concurrency:2, timeoutMs:3000, runTimeoutMs:12000,
    maxArtifactBytes:32768, maxTotalArtifactBytes:65536, maxArtifactDepth:16} };
const plan = { inputs, definition, order:definition.nodes.map(n=>n.id),
  inputsSHA256:sha(canonical(inputs)), definitionSHA256:sha(canonical(definition)) };
const attempt = attemptId => ({ attemptId, studyId:'Silicon', sourceSHA256,
  methodSHA256:sha(readFileSync(fileURLToPath(import.meta.url))), runtimeSHA256:sha(process.version),
  environmentSHA256:sha(process.platform+process.arch), permissionsSHA256:sha('test-only-local-inventory') });
const invoke = ({id}, parents) => {
  const values = {
    Cell: () => ({sites:crystal.sites, periodic:crystal.periodic}),
    Sites: () => parents.Cell.artifact.value.sites.map(site=>site.id),
    Periodic: () => parents.Cell.artifact.value.periodic,
    Summary: () => ({sites:parents.Sites.artifact.value.length, periodic:parents.Periodic.artifact.value})
  };
  return {value:values[id](),receipt:{sourceSHA256,operator:id}};
};
const host = publish => ({authorize:()=>true, invoke, publish});

// Retain catalogue identity and a user-supplied sampling request independently.
// The join only binds records. It consumes no electronic operator.
async function changedSelection(body,ledger) {
  const inventory=JSON.parse(source);
  const other=inventory.find(row=>row.id!==crystal.id && row.sites?.length);
  assert.ok(other);
  const slot=guardedStudySlot(body,ledger,'EditedInventory',()=>true);
  const owner=id=>({...attempt(id),studyId:'EditedInventory'});
  const graph={...definition,id:'JoinedInventory', nodes:[
    node('Cell',[]),node('Sites',['Cell']),
    {...node('Sampling',[]),bindings:[{port:'grid',input:'grid'}]},
    node('Summary',['Sites','Sampling'])
  ], outputs:['Summary','Sites','Sampling']};
  const admitted=(selection,grid)=>{
    const inputs={selection,grid};
    return {definition:graph,order:graph.nodes.map(row=>row.id),inputs,
      inputsSHA256:sha(canonical(inputs)),definitionSHA256:sha(canonical(graph))};
  };
  const receiptFor=id=>({sourceSHA256,operator:id,scope:'inventory-only'});
  const operate=({id},parents,signal,ports)=>{
    const inventoryValue={
      Cell:()=>inventory.find(row=>row.id===ports.selection),
      Sites:()=>({id:parents.Cell.artifact.value.id,ordered:parents.Cell.artifact.value.sites.map(site=>site.id)}),
      Sampling:()=>ports.grid,
      Summary:()=>({sites:parents.Sites.artifact.value,grid:parents.Sampling.artifact.value})
    };
    if (id==='Sampling' && ports.grid===null) throw Object.assign(Error('Grid unavailable'),{code:'MISSING_GRID'});
    return {value:inventoryValue[id](),receipt:receiptFor(id)};
  };
  const native={invoke:operate,authorize:()=>true};
  const mesh=admitted(crystal.id,[2,2,2]);
  const original=await runCheckpointedStudy(mesh,owner('Initial'),{...native,publish:slot.publisher()});
  const previous=slot.read();
  assert.equal(previous.custody.checkpointSHA256,original.lastCheckpointSHA256);
  async function change(previousPlan,previousOwner,retained,nextPlan,nextId) {
    const next=await runCheckpointedStudy(nextPlan,owner(nextId),{
      ...native,publish:slot.publisher(retained.custody),
      authenticateInputRebind({custody}){
        assert.deepEqual(custody,retained.custody);
        return {preflight:previousPlan,owner:previousOwner};
      }
    },retained);
    const fresh=await runCheckpointedStudy(nextPlan,owner(nextId+'Clean'),{...native,publish:()=>true});
    assert.deepEqual(next.settlement.results,fresh.settlement.results);
    assert.deepEqual(next.settlement.outputs,fresh.settlement.outputs);
    assert.equal(slot.read().custody.checkpointSHA256,next.lastCheckpointSHA256);
    assert.equal(next.terminalRetention,'stored');
    return next;
  }
  const finer=admitted(crystal.id,[4,4,4]);
  const gridEdit=await change(mesh,owner('Initial'),previous,finer,'GridEdit');
  assert.deepEqual(gridEdit.reused,['Cell','Sites']);
  assert.deepEqual(gridEdit.dispatched,['Sampling','Summary']);
  assert.deepEqual(gridEdit.settlement.outputs[0].artifact.value.grid,[4,4,4]);
  const replacement=admitted(other.id,[4,4,4]);
  const swapped=await change(finer,owner('GridEdit'),slot.read(),replacement,'OtherRecord');
  assert.deepEqual(swapped.reused,['Sampling']);
  assert.deepEqual(swapped.dispatched,['Cell','Sites','Summary']);
  assert.equal(swapped.settlement.outputs[0].artifact.value.sites.id,other.id);
  const absent=admitted(other.id,null);
  const missing=await change(replacement,owner('OtherRecord'),slot.read(),absent,'GridGap');
  assert.deepEqual(missing.reused,['Cell','Sites']);
  assert.equal(missing.settlement.outputs[0].status,'skipped');
  assert.equal(missing.settlement.outputs[1].status,'succeeded');
  assert.equal(missing.settlement.outputs[2].code,'MISSING_GRID');
  assert.deepEqual(JSON.parse(slot.read().text).completed.map(row=>row.id),['Cell','Sites']);
}
const cleanWrites=[];
const clean=await runCheckpointedStudy(plan,attempt('First'),host((text,custody,prior)=>{
  cleanWrites.push({text,custody,prior});
  return true;
}));
assert.equal(cleanWrites.length,3);
assert.equal(clean.settlement.outputs.length,2);
const [first,last]=cleanWrites;
if (process.argv[2]==='unconfirmed') {
  const db=new DatabaseSync(process.argv[3]), ledger=new DatabaseSync(process.argv[4]);
  const guarded=guardedStudySlot(db,ledger,'Silicon',({action})=>{
    if (action==='confirm-receipt') process.exit(74);
    return true;
  });
  await runCheckpointedStudy(plan,attempt('Lost'),host(guarded.publisher()));
  assert.fail('Expected process exit after body commit and before receipt confirmation.');
} else if (process.argv[2]==='writer') {
  const db=new DatabaseSync(process.argv[3]);
  const save=studyCheckpointSlot(db,'Silicon',()=>true).publisher();
  await runCheckpointedStudy(plan,attempt('First'),host((...args)=>{
    assert.equal(save(...args),true);
    process.exit(73);
  }));
  assert.fail('Expected process exit after committing the first checkpoint.');
} else {
  const directory=mkdtempSync(join(tmpdir(),'retained-study-'));
  const file=join(directory,'test.sqlite');
  const child=spawnSync(process.execPath,[fileURLToPath(import.meta.url),'writer',file],
    {timeout:20000,encoding:'utf8',windowsHide:true});
  assert.equal(child.status,73,child.stderr);
  const db=new DatabaseSync(file), peer=new DatabaseSync(file);
  try {
    const store=studyCheckpointSlot(db,'Silicon',()=>true);
    const other=studyCheckpointSlot(peer,'Silicon',()=>true);
    const denied=studyCheckpointSlot(peer,'Silicon',()=>false);
    const resume=store.read(first.custody);
    assert.equal(resume.text,first.text);
    await assert.rejects(runCheckpointedStudy(plan,{...attempt('ChangedSource'),sourceSHA256:sha('changed source')},
      host(store.publisher(first.custody)),resume),{code:'STALE_CHECKPOINT'});
    await assert.rejects(runCheckpointedStudy(plan,{...attempt('ChangedPermission'),
      permissionsSHA256:sha('changed live selection')},host(store.publisher(first.custody)),resume),
      {code:'STALE_CHECKPOINT'});
    assert.throws(()=>denied.read(first.custody),{code:'PERMISSION_DENIED'});
    assert.throws(()=>store.read(first.custody,AbortSignal.abort()),{code:'CANCELLED'});
    assert.throws(()=>denied.publisher()(last.text,last.custody,last.prior),{code:'PERMISSION_DENIED'});
    assert.throws(()=>store.publisher()(last.text,first.custody,null),{code:'STALE_CHECKPOINT'});
    assert.equal(other.publisher()(first.text,first.custody,null),false);
    db.exec('BEGIN');
    assert.throws(()=>store.publisher()(last.text,last.custody,last.prior),{code:'TRANSACTION_PENDING'});
    db.exec('ROLLBACK');
    const next=await runCheckpointedStudy(plan,attempt('Second'),host(store.publisher(first.custody)),resume);
    assert.deepEqual(next.reused,['Cell']);
    assert.deepEqual(next.dispatched,['Sites','Periodic','Summary']);
    assert.deepEqual(next.settlement.outputs,clean.settlement.outputs);
    assert.deepEqual(next.settlement.results,clean.settlement.results);
    assert.deepEqual(next.settlement.results.find(row=>row.id==='Cell').artifact,
      clean.settlement.results.find(row=>row.id==='Cell').artifact);
    assert.equal(next.publicationUnconfirmed,false);
    assert.equal(other.publisher()(last.text,last.custody,last.prior),false);
    assert.throws(()=>other.read(first.custody),{code:'STALE_CHECKPOINT'});
    const pin={attemptId:'Second',checkpointSHA256:next.lastCheckpointSHA256};
    assert.equal(JSON.parse(other.read(pin).text).completed.length,4);
    assert.equal(db.prepare('SELECT count(*) AS n FROM cd_study_checkpoint_v1').get().n,1);
    db.exec("UPDATE cd_study_checkpoint_v1 SET body=body || ' '");
    assert.throws(()=>other.read(pin),{code:'STALE_CHECKPOINT'});
    console.log('Silicon inventory restored after writer exit, exact branch parity, stale writer and altered body refused.');
  } finally {
    peer.close();
    db.close();
    unlinkSync(file);
    rmdirSync(directory);
  }

  const space=mkdtempSync(join(tmpdir(),'private-receipt-'));
  const dataFile=join(space,'body.sqlite'), receiptFile=join(space,'receipt.sqlite');
  const crash=spawnSync(process.execPath,[fileURLToPath(import.meta.url),'unconfirmed',dataFile,receiptFile],
    {timeout:20000,encoding:'utf8',windowsHide:true});
  assert.equal(crash.status,74,crash.stderr);
  const data=new DatabaseSync(dataFile), ledger=new DatabaseSync(receiptFile), alias=new DatabaseSync(dataFile);
  try {
    assert.throws(()=>guardedStudySlot(data,alias,'Silicon',()=>true),{code:'SEPARATE_FILES_REQUIRED'});
    await changedSelection(data,ledger);
    const guarded=guardedStudySlot(data,ledger,'Silicon',()=>true);
    const otherStudy=guardedStudySlot(data,ledger,'SecondStudy',()=>true);
    assert.throws(()=>otherStudy.read(),{code:'MISSING_RECEIPT'});
    assert.throws(()=>otherStudy.publisher()(first.text,first.custody,null),{code:'STALE_CHECKPOINT'});
    assert.throws(()=>otherStudy.reconcile(),{code:'MISSING_RECEIPT'});
    ledger.exec('BEGIN');
    assert.throws(()=>guarded.reconcile(),{code:'TRANSACTION_PENDING'});
    ledger.exec('ROLLBACK');
    assert.throws(()=>guarded.read(),{code:'PENDING_RECEIPT'});
    assert.throws(()=>guarded.reconcile(AbortSignal.abort()),{code:'CANCELLED'});
    const restricted=guardedStudySlot(data,ledger,'Silicon',({action})=>action!=='reconcile-receipt');
    assert.throws(()=>restricted.reconcile(),{code:'PERMISSION_DENIED'});
    let recovered=guarded.reconcile();
    assert.equal(recovered.custody.attemptId,'Lost');
    assert.deepEqual(guarded.read(),recovered);
    assert.throws(()=>guarded.reconcile(),{code:'NO_PENDING_RECEIPT'});
    const changedPermissionAttempt={...attempt('ChangedPermission'),
      permissionsSHA256:sha('different live permission identity')};
    await assert.rejects(runCheckpointedStudy(plan,changedPermissionAttempt,
      host(guarded.publisher(recovered.custody)),recovered),{code:'STALE_CHECKPOINT'});
    const beforeRevokedReuse=guarded.read();
    const revokedReuse=await runCheckpointedStudy(plan,attempt('RevokedReuse'),{
      authorize:({action})=>action!=='reuse', invoke, publish:guarded.publisher(beforeRevokedReuse.custody)
    },beforeRevokedReuse);
    assert.deepEqual(revokedReuse.reused,[]);
    assert.deepEqual(revokedReuse.dispatched,[]);
    assert.equal(revokedReuse.settlement.results[0].code,'PERMISSION_DENIED');
    assert.ok(revokedReuse.settlement.results.slice(1).every(row=>row.status==='skipped'));
    assert.deepEqual(guarded.read(),beforeRevokedReuse);
    const authorizationRequests=[];
    const revokedHost={
      invoke,
      authorize(request) {
        authorizationRequests.push({action:request.action,node:request.node.id,
          binding:request.binding,artifactSHA256:request.artifactSHA256});
        // Cell reuse was re-approved from current host state. Revoke only the
        // Periodic branch; the independent Sites branch remains authorized.
        return request.action==='reuse' ? request.node.id==='Cell'
          : request.node.id==='Sites';
      },
      publish:guarded.publisher(recovered.custody)
    };
    const partial=await runCheckpointedStudy(plan,attempt('PermissionRefresh'),revokedHost,recovered);
    assert.deepEqual(partial.reused,['Cell']);
    assert.deepEqual(partial.dispatched,['Sites']);
    assert.equal(authorizationRequests.some(row=>row.action==='execute'&&row.node==='Periodic'),true);
    assert.equal(authorizationRequests.some(row=>row.action==='execute'&&row.node==='Summary'),false);
    assert.equal(authorizationRequests.every(row=>row.binding.sourceSHA256===sourceSHA256),true);
    assert.equal(authorizationRequests.every(row=>row.artifactSHA256===null ||
      /^[a-f0-9]{64}$/.test(row.artifactSHA256)),true);
    recovered=guarded.read();
    assert.equal(recovered.custody.attemptId,'PermissionRefresh');
    assert.deepEqual(JSON.parse(recovered.text).completed.map(row=>row.id),['Cell','Sites']);
    const stale=guarded.publisher(recovered.custody);
    const denied=guardedStudySlot(data,ledger,'Silicon',({action})=>action!=='publish');
    assert.throws(()=>denied.publisher(recovered.custody)(first.text,first.custody,null),{code:'PERMISSION_DENIED'});
    assert.throws(()=>stale(first.text,last.custody,null),{code:'STALE_CHECKPOINT'});
    assert.deepEqual(guarded.read(),recovered);
    const resumed=await runCheckpointedStudy(plan,attempt('Back'),host(guarded.publisher(recovered.custody)),recovered);
    assert.deepEqual(resumed.reused,['Cell','Sites']);
    assert.deepEqual(resumed.dispatched,['Periodic','Summary']);
    assert.deepEqual(resumed.settlement.results,clean.settlement.results);
    assert.deepEqual(resumed.settlement.outputs,clean.settlement.outputs);
    assert.equal(resumed.publicationUnconfirmed,false);
    assert.equal(stale(first.text,first.custody,null),false);
    const latest=guarded.read();
    assert.equal(latest.custody.checkpointSHA256,resumed.lastCheckpointSHA256);
    assert.equal(JSON.parse(latest.text).completed.length,4);
    data.prepare("UPDATE cd_study_checkpoint_v1 SET body=?,attempt=?,pin=? WHERE study='Silicon'")
      .run(recovered.text,recovered.custody.attemptId,recovered.custody.checkpointSHA256);
    assert.throws(()=>guarded.read(),{code:'STALE_CHECKPOINT'});
    ledger.exec("UPDATE cd_study_receipt_v1 SET pending=1 WHERE study='Silicon'");
    assert.throws(()=>guarded.reconcile(),{code:'STALE_CHECKPOINT'});
    assert.throws(()=>guarded.read(),{code:'PENDING_RECEIPT'});
    console.log('Independent receipt reconciled after exit 74. Exact branch parity. Older body and stale writer rejected.');
  } finally {
    alias.close();
    ledger.close();
    data.close();
    unlinkSync(dataFile);
    unlinkSync(receiptFile);
    rmdirSync(space);
  }
}
