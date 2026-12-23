// Hosted-only provisioning for the existing opt-in WebGPU-MD shifted-LJ path.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { assertHostedEnvironment } from './acquisition.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const blob = b => createHash('sha1').update('blob '+b.length+'\0').update(b).digest('hex');
const threeCommit = '7a4f6b6637fbf10f1f36c9bb1f34b32452e516c6';
const threeMembers = [
  ['build/three.core.js','2054c6bc9c934629ae6a961fca8e6ae6cc5bb442',1405971],
  ['LICENSE','cf781430404b0ae0ba7d8dea3457a3515dd7c9b9',1081],
];
async function pinned(repository, commit, name, size, gitBlob, digest) {
  assert.match(repository, /^[A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+$/);
  assert.match(commit, /^[0-9a-f]{40}$/);
  assert.ok(name.split('/').every(p=>p && p!=='.' && p!=='..') && !name.includes('\\'));
  assert.ok(Number.isSafeInteger(size) && size>0 && size<=1500000);
  const response=await fetch('https://raw.githubusercontent.com/'+repository+'/'+commit+'/'+name,
    {redirect:'error',credentials:'omit',signal:AbortSignal.timeout(30000)});
  assert.ok(response.status===200 && response.body, 'pinned GitHub member unavailable');
  const reader=response.body.getReader(), chunks=[];let length=0;
  try {for(;;){const {value,done}=await reader.read();if(done)break;
    length+=value.length;assert.ok(length<=size,'member size');chunks.push(Buffer.from(value));}}
  finally {await reader.cancel().catch(()=>{});}
  const bytes=Buffer.concat(chunks);
  assert.equal(length,size);assert.equal(blob(bytes),gitBlob);
  if(digest) assert.equal(sha(bytes),digest);
  return bytes;
}
export async function stageDataViewerWebgpuMd(siteRoot) {
  assertHostedEnvironment();
  assert.ok(process.env.GITHUB_REPOSITORY==='wowo515151/crystal-developer' &&
    /^[0-9a-f]{40}$/.test(process.env.GITHUB_SHA??'') && process.env.EXPECTED_SHA===process.env.GITHUB_SHA &&
    /^[1-9][0-9]*$/.test(process.env.GITHUB_RUN_ATTEMPT??'') && /^[0-9]+$/.test(process.env.GITHUB_RUN_ID??'') &&
    process.env.GITHUB_EVENT_NAME==='workflow_dispatch' &&
    (['dataviewer-pages','packaged-webgpu-md'].some(name=>process.env.GITHUB_WORKFLOW_REF===
      'wowo515151/crystal-developer/.github/workflows/'+name+'.yml@refs/heads/main') ||
     (process.env.WEBGPU_MD_STEP_CANDIDATE==='true' && process.env.GITHUB_WORKFLOW_REF===
       'wowo515151/crystal-developer/.github/workflows/packaged-webgpu-md.yml@refs/heads/luna-webgpu-md-step-20261223')) &&
    process.env.HOSTED_EXECUTION_AUTHORIZED==='true' && process.version==='v24.22.3' &&
    !process.env.NODE_OPTIONS && !process.env.NODE_PATH, 'selected hosted scope');
  const pinBytes=readFileSync('solver-pipeline/webgpu-md-runtime/source-pin.json');
  assert.equal(sha(pinBytes),'44d39937ec2cb1d5560829538d4323504cdee2c6104877c7b1692d0c96c1bfad');
  const pin=JSON.parse(pinBytes);
  assert.equal(pin.repository,'andeplane/webgpu-md');
  assert.equal(pin.commit,'f18e180488b6b8512ae8f858100e9d57248fe944');
  assert.equal(pin.tree,'01b43c08651c03bac4158dd97cf290928a705918');
  assert.equal(pin.three.version,'0.181.2');assert.equal(pin.files.length,12);
  if(process.env.WEBGPU_MD_STEP_CANDIDATE==='true'){const extraBytes=readFileSync('solver-pipeline/webgpu-md-runtime/step-pins.json');
  assert.equal(sha(extraBytes),'9c3312b14846795f0fa9119ed993b46b8bd8c09d17351609fee9f12e921be2de');
  const extra=JSON.parse(extraBytes); assert.equal(extra.sourceCommit,pin.commit); assert.equal(extra.files.length,3);
  pin.files.push(...extra.files);}
  const parent=realpathSync(process.env.RUNNER_TEMP);
  const root=path.join(parent,'webgpu-md-private-'+process.env.GITHUB_RUN_ID+'-'+process.env.GITHUB_RUN_ATTEMPT+'-selected');
  const destination=path.join(siteRoot,'assets/solvers/webgpu-md-f18e180488b6');
  assert.ok(!existsSync(root) && !existsSync(destination),'fresh selected output required');
  mkdirSync(root,{mode:0o700});
  try {
    // Sequential bounded reads avoid an unbounded acquisition fanout.
    for(const f of pin.files) {
      const bytes=await pinned(pin.repository,pin.commit,f.name,f.bytes,f.blob,f.sha256);
      const file=path.join(root,'upstream',f.name);
      mkdirSync(path.dirname(file),{recursive:true});writeFileSync(file,bytes,{flag:'wx'});
    }
    const members={};
    for(const [name,gitBlob,size] of threeMembers) {
      const bytes=await pinned('mrdoob/three.js',threeCommit,name,size,gitBlob);
      const file=path.join(root,'three',name);
      mkdirSync(path.dirname(file),{recursive:true});writeFileSync(file,bytes,{flag:'wx'});
      members['package/'+name]={bytes:bytes.length,sha256:sha(bytes)};
    }
    writeFileSync(path.join(root,'stage-report.json'),JSON.stringify({sourceCommit:pin.commit,sourceTree:pin.tree,
      three:{integrity:pin.three.integrity,members},files:pin.files}),{flag:'wx'});
    execFileSync(process.execPath,['scripts/link-webgpu-md-mandatory.mjs'],{
      env:{...process.env,WEBGPU_MD_SELECTED_ONLY:'true'},stdio:['ignore','pipe','pipe'],timeout:60000});
    const manifestBytes=readFileSync(path.join(root,'site-manifest.json')), manifest=JSON.parse(manifestBytes);
    const prefix='assets/solvers/webgpu-md-f18e180488b6/';
    assert.ok(manifest.files.length>5 && manifest.files.length<60);
    for(const f of manifest.files) {
      assert.ok(f.name.startsWith(prefix) && !f.name.split('/').includes('..'));
      const bytes=readFileSync(path.join(root,'site',f.name));
      assert.equal(bytes.length,f.bytes);assert.equal(sha(bytes),f.sha256);
    }
    mkdirSync(path.dirname(destination),{recursive:true});
    cpSync(path.join(root,'site',prefix),destination,{recursive:true,errorOnExist:true,force:false});
    return {sourceCommit:pin.commit,threeVersion:pin.three.version,threeGitCommit:threeCommit,
      manifestSHA256:sha(manifestBytes),files:manifest.files.length,execution:'opt-in WebGPU compute'};
  } finally {
    assert.equal(path.dirname(realpathSync(root)),parent);
    rmSync(root,{recursive:true,force:false});
  }
}
