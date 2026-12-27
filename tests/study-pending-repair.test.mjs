import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtempSync, readFileSync, rmdirSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { canonical } from '../packages/imports/src/json.ts';
import { guardedStudySlot } from '../packages/projects/src/study-receipt-sqlite.mjs';

const hash = value => createHash('sha256').update(value).digest('hex');
function saved(attemptId, label) {
  const text=canonical({schema:'study-parent-checkpoint@1',binding:{studyId:'Inventory'},attemptId,
    completed:[{id:'A',value:label,receipt:{kind:'data-only'},sha256:hash(canonical(label))}]});
  return {text,custody:{attemptId,checkpointSHA256:hash(text)}};
}

if (process.argv[2]==='interrupt') {
  const [bodyFile,ledgerFile,escrow,mode]=process.argv.slice(3);
  const body=new DatabaseSync(bodyFile),ledger=new DatabaseSync(ledgerFile);
  const host=guardedStudySlot(body,ledger,'Inventory',()=>true);
  const first=saved('First','accepted parent');
  if (mode!=='insert') assert.equal(host.publisher()(first.text,first.custody,null),true);
  const next=saved(mode==='new-attempt'?'Next':'First','accepted terminal');
  // The native host retained its own exact bytes before the write. End the
  // process inside the body statement, after the separate receipt commit.
  writeFileSync(escrow,next.text,{flag:'wx'});
  body.function('exit_writer',()=>process.exit(75));
  body.exec('CREATE TEMP TRIGGER interrupt BEFORE '+(mode==='insert'?'INSERT':'UPDATE')+
    ' ON cd_study_checkpoint_v1 BEGIN SELECT exit_writer(); END');
  const prior=mode==='new-attempt' ? first.custody : null;
  const previousPin=mode==='same-attempt' ? first.custody.checkpointSHA256 : null;
  host.publisher(prior)(next.text,next.custody,previousPin);
  assert.fail('Writer must stop before the body commit');
} else {
  for (const mode of ['insert','same-attempt','new-attempt']) test('exact reserved repair after writer exit: '+mode,t=>{
    const directory=mkdtempSync(join(tmpdir(),'study-pending-'));
    const files=['body.sqlite','ledger.sqlite','copy.json'].map(name=>join(directory,name));
    const writer=spawnSync(process.execPath,[fileURLToPath(import.meta.url),'interrupt',...files,mode],
      {windowsHide:true,timeout:10000,encoding:'utf8',env:{...process.env,NODE_OPTIONS:'',NODE_PATH:''}});
    assert.equal(writer.status,75,writer.stderr);
    const body=new DatabaseSync(files[0]),ledger=new DatabaseSync(files[1]);
    t.after(()=>{
      ledger.close();
      body.close();
      for(const file of files) unlinkSync(file);
      rmdirSync(directory);
    });
    const host=guardedStudySlot(body,ledger,'Inventory',()=>true);
    const first=saved('First','accepted parent');
    const prior=mode==='insert'?null:first.custody;
    const candidate=readFileSync(files[2],'utf8');
    const pending=ledger.prepare('SELECT attempt,pin,pending FROM cd_study_receipt_v1').get();
    assert.equal(pending.pending,1);
    assert.equal(pending.pin,hash(candidate));
    assert.throws(()=>host.read(),{code:'PENDING_RECEIPT'});
    assert.throws(()=>host.reconcile(),{code:'STALE_CHECKPOINT'});
    const snapshot=()=>body.prepare('SELECT attempt,pin,body FROM cd_study_checkpoint_v1').get();
    const before=snapshot();
    assert.equal(before?.body,prior ? first.text : undefined);
    const restricted=guardedStudySlot(body,ledger,'Inventory',({action})=>action!=='restore-pending-body');
    assert.throws(()=>restricted.restorePending(candidate,prior),{code:'PERMISSION_DENIED'});
    const abort=new AbortController();
    const withdrawn=guardedStudySlot(body,ledger,'Inventory',({action})=>{
      if (action==='restore-pending-body') abort.abort();
      return true;
    });
    assert.throws(()=>withdrawn.restorePending(candidate,prior,abort.signal),{code:'CANCELLED'});
    assert.throws(()=>host.restorePending(candidate,prior,AbortSignal.abort()),{code:'CANCELLED'});
    assert.throws(()=>host.restorePending(first.text,prior),{code:'STALE_CHECKPOINT'});
    assert.throws(()=>host.restorePending(candidate+' ',prior),{code:'STALE_CHECKPOINT'});
    assert.throws(()=>host.restorePending(candidate,saved('Other','stale').custody),{code:'STALE_CHECKPOINT'});
    assert.deepEqual(snapshot(),before);
    assert.throws(()=>host.read(),{code:'PENDING_RECEIPT'});
    let recovered;
    if (mode==='same-attempt') {
      const hold=guardedStudySlot(body,ledger,'Inventory',({action})=>action!=='confirm-receipt');
      assert.throws(()=>hold.restorePending(candidate,prior),{code:'PERMISSION_DENIED'});
      assert.equal(snapshot().body,candidate);
      assert.throws(()=>host.read(),{code:'PENDING_RECEIPT'});
      assert.throws(()=>host.restorePending(candidate,prior),{code:'STALE_CHECKPOINT'});
      recovered=host.reconcile();
    } else recovered=host.restorePending(candidate,prior);
    assert.equal(recovered.text,candidate);
    assert.equal(recovered.custody.checkpointSHA256,pending.pin);
    assert.deepEqual(host.read(),recovered);
    assert.throws(()=>host.restorePending(candidate,prior),{code:'NO_PENDING_RECEIPT'});
    assert.deepEqual(host.read(),recovered);
  });
}
