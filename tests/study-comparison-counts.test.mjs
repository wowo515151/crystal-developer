import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { canonical } from '../packages/imports/src/json.ts';
import { createOwnedProjectStore, ownedProjectSchemaPins } from '../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../packages/projects/src/store.ts';
import { WorkbenchProjectSession } from '../apps/headless/src/project-session.ts';
import { saveStudyAttempt, exportStudyAttemptPackage } from '../apps/headless/src/study-attempt-project.mjs';

const command=fileURLToPath(new URL('../apps/headless/commands/compare-study-attempts.mjs',import.meta.url));
const hash=text=>createHash('sha256').update(text).digest('hex');
const projectId='project:private-attempt-logs';

function synthetic(attemptId,cancelled) {
  const binding={ studyId:'study.private',attemptId,sourceSHA256:hash('private-basis'),methodSHA256:hash('label-only'),
    runtimeSHA256:hash('simulated'),environmentSHA256:hash('no solver'),permissionsSHA256:hash('inert'),
    definitionSHA256:hash('same graph'),inputsSHA256:hash(attemptId) };
  const record={ schema:'typed-study-settlement@1',binding,cancelled,rows:[
    {id:'PrivateSame',phase:'settled',status:'succeeded',artifactSHA256:hash('same')},
    {id:'PrivateDifferent',phase:'settled',status:'succeeded',artifactSHA256:hash(attemptId)},
    cancelled ? {id:'PrivateStop',phase:'interrupted',status:'cancelled',artifactSHA256:null}
      : {id:'PrivateStop',phase:'settled',status:'succeeded',artifactSHA256:hash('end')}
  ] };
  return {expectedBinding:binding,expectedNodeIds:record.rows.map(row=>row.id),record,recordedSHA256:hash(canonical(record))};
}

async function selectionAndPackage() {
  const source='',inputs={};
  const document={source:{documentId:'document:count-demo',revision:1,source,hash:hash(source)},
    input:{revision:1,schemaId:'urn:crystal:v1:JsonRecord',schemaVersion:'1',schemaHash:ownedProjectSchemaPins.JsonRecord,inputs,hash:hash('{}')},
    packs:[],priceOverrides:{},authoredRecords:[],preferences:{}};
  const store=createOwnedProjectStore(new MemoryProjectBackend(),{hash:async text=>hash(text),timestamp:()=> '2026-12-27T00:00:00.000Z'});
  const session=await WorkbenchProjectSession.open(store,projectId,'Private example',document);
  const first=synthetic('before-private',true),second=synthetic('after-private',false);
  await saveStudyAttempt(session,first,projectId,1,()=>true);
  await saveStudyAttempt(session,second,projectId,2,()=>true);
  const pack=await exportStudyAttemptPackage(session,projectId,3,()=>true,()=>true);
  return {payload:pack.text,selection:{projectId,revision:3,packageSHA256:pack.packageSHA256,
    beforeSHA256:first.recordedSHA256,afterSHA256:second.recordedSHA256}};
}

function run(args,selection={},payload='') {
  const result=spawnSync(process.execPath,[command,...args],{
    input:JSON.stringify(selection)+'\n'+payload,encoding:'utf8',timeout:10000,windowsHide:true,
    env:{...process.env,NODE_OPTIONS:'',NODE_PATH:''}
  });
  assert.ifError(result.error);
  return result;
}

test('counts-only pairs completed nodes without disclosing either attempt', async()=>{
  const {selection,payload}=await selectionAndPackage();
  const full=run([],selection,payload);
  assert.equal(full.status,0,full.stderr);
  const value=JSON.parse(full.stdout);
  assert.equal(value.projectId,projectId);
  assert.deepEqual(value.rows.map(row=>row.sameArtifactDigest),[true,false,null]);
  const limited=run(['--counts-only'],selection,payload);
  assert.equal(limited.status,0,limited.stderr);
  assert.equal(limited.stderr,'');
  assert.deepEqual(JSON.parse(limited.stdout),{schema:'typed-study-history-counts@1',
    pairedSuccessfulBoth:2,unchangedArtifact:1,changedDigest:1,unpaired:1,beforeCancelled:1,afterCancelled:0});
  for(const secret of [projectId,selection.packageSHA256,selection.beforeSHA256,selection.afterSHA256,
    'PrivateSame','PrivateStop','study.private','before-private','after-private','PrivateDifferent'])
    assert(!limited.stdout.includes(secret));
});

test('separate custody pins and selection order still bind every support response',async()=>{
  const {selection,payload}=await selectionAndPackage();
  for(const override of [{beforeSHA256:hash('wrong')},{afterSHA256:hash('wrong')},{packageSHA256:hash('wrong')},
    {beforeSHA256:selection.afterSHA256,afterSHA256:selection.beforeSHA256},{revision:2},{projectId:'project:other'}]){
    const result=run(['--counts-only'],{...selection,...override},payload);
    assert.equal(result.status,1);
    assert.equal(result.stdout,'');
    assert.match(result.stderr,/^STUDY_HISTORY_REJECTED (STALE_STUDY|STALE_SETTLEMENT)\s*$/);
  }
});

test('mistyped, repeated and mixed arguments fail before reading the package',()=>{
  for(const args of [['--counts-only','private-path'],['--counts-only','--counts-only'],['--count-only'],['extra']]){
    const result=run(args);
    assert.equal(result.status,1);
    assert.equal(result.stdout,'');
    assert.equal(result.stderr,'STUDY_HISTORY_REJECTED VALIDATION_FAILED\n');
  }
});
