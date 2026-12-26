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
const cleanWrites=[];
const clean=await runCheckpointedStudy(plan,attempt('First'),host((text,custody,prior)=>{
  cleanWrites.push({text,custody,prior});
  return true;
}));
assert.equal(cleanWrites.length,2);
assert.equal(clean.settlement.outputs.length,2);
const [first,last]=cleanWrites;
if (process.argv[2]==='writer') {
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
    assert.equal(next.publicationUnconfirmed,false);
    assert.equal(other.publisher()(last.text,last.custody,last.prior),false);
    assert.throws(()=>other.read(first.custody),{code:'STALE_CHECKPOINT'});
    const pin={attemptId:'Second',checkpointSHA256:next.lastCheckpointSHA256};
    assert.equal(JSON.parse(other.read(pin).text).completed.length,3);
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
}
