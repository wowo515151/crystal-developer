// First-party hosted API metadata inspection. Never execute or persist upstream source.
import { createHash } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
const commit='f18e180488b6b8512ae8f858100e9d57248fe944';
const pins={"LICENSE":"261eeb9e9f8b2b4b0d119366dda99c6fd7d35c64","package.json":"7fbb898c4ffe30860c049f1d099826369007a3b2","src/compute/CellList.ts":"4dd96b07f33d19dc145172a4f3c303c6842d9ea7","src/compute/NeighborList.ts":"0ab9cdbc2112fe9304d10b35828776e200415475","src/compute/WebGPUContext.ts":"3ce2ca5099b7927e0fd5a46cb4e05fb2a14d2b44","src/core/SimulationBox.ts":"04e04225eda49da3203b30c46df5e2a3bd73f07c","src/core/SimulationState.ts":"b867a68c1889da5ddb0e512838f5297be24389cf","src/integrators/Integrator.ts":"645a7f90818c96d44257fa67e8186b9891e41420","src/integrators/VelocityVerlet.ts":"f91f48cad7bc1ed855ec6699aaa505bbc55a9241","src/pair-styles/PairLJCut.ts":"d294442b9dc27b5da48707ac26fe69fda949767f","src/pair-styles/PairStyle.ts":"bb3347f7525406acfe3b988451184c0165a0e60a","src/shaders/cellList.wgsl":"78ba327116a56a130190b155c72aa7a4b01ace10","src/shaders/neighborList.wgsl":"27cdb202d91d9553ee8a7f782c3caf367781213f","src/shaders/pairLJCut.wgsl":"e674d42cc0fa67e3b61bc0731f89030fedd45a32","src/shaders/velocityVerlet.wgsl":"02b2a99f0875ea7644c1bc31de606bb71a8a4955"};
const api='https://api.github.com/repos/andeplane/webgpu-md/git/blobs/';
const hash=(alg,bytes)=>createHash(alg).update(bytes).digest('hex');
let stage='scope', status=null;
const fail=code=>{throw Object.assign(new Error(code),{safeCode:code});};
function apiMetadata(name,text) {
  if(name==='LICENSE') return {apache2:/Apache License[\s\S]{0,100}Version 2\.0/iu.test(text)};
  if(name==='package.json') {const p=JSON.parse(text); return {license:p.license,dependencies:Object.keys(p.dependencies??{}).sort(),devDependencies:Object.keys(p.devDependencies??{}).sort()};}
  const declarations=[];
  const method=/^\s*(?:(?:export|public|private|protected|static|async|readonly|override)\s+)*(constructor|[A-Za-z_]\w*)\s*\(([^()\r\n]{0,600})\)\s*(?::\s*([A-Za-z_]\w*(?:\[\])?))?\s*[{;]/gmu;
  if(name.endsWith('.ts')) for(const m of text.matchAll(method)) {
    const params=[...m[2].matchAll(/([A-Za-z_]\w*)\??\s*:\s*([A-Za-z_]\w*(?:\[\])?)/gu)].map(p=>({name:p[1],type:p[2]}));
    declarations.push({name:m[1],params,returnType:m[3]??null,line:text.slice(0,m.index).split('\n').length});
    if(declarations.length>80) fail('DECLARATION_LIMIT');
  }
  const bindings=[];
  if(name.endsWith('.wgsl')) for(const m of text.matchAll(/@group\((\d+)\)\s*@binding\((\d+)\)\s*var(?:<([A-Za-z_,\s]+)>)?\s+([A-Za-z_]\w*)\s*:\s*([A-Za-z_]\w*(?:<[^;\r\n]{1,100}>)?)\s*;/gu)) {
    bindings.push({group:Number(m[1]),binding:Number(m[2]),address:m[3]??null,name:m[4],type:m[5]});
    if(bindings.length>40) fail('BINDING_LIMIT');
  }
  const terms=['initialStep','finalStep','step','integrate','dt','mass','position','velocity','force','half','dispatchWorkgroups','setPipeline','setBindGroup','createComputePipeline','readForces','readPositions','readVelocities','writeBuffer','submit','positionsBuffer','velocitiesBuffer','forcesBuffer','Vector3','three','Float32Array','Float64Array','requestAdapter','requestDevice','dispatchWorkgroups','mapAsync','angstrom','kelvin','reduced','epsilon','sigma','mass','timestep','cutoff','periodic','workgroup_size'];
  const markers=Object.fromEntries(terms.map(t=>[t,[...text.matchAll(new RegExp('\\b'+t+'\\b','giu'))].slice(0,24).map(m=>text.slice(0,m.index).split('\n').length)]).filter(([,lines])=>lines.length));
  return {declarations,bindings,markers};
}
async function inspect() {
  if(process.env.GITHUB_ACTIONS!=='true'||process.env.GITHUB_REPOSITORY!=='wowo515151/crystal-developer'||process.env.GITHUB_EVENT_NAME!=='workflow_dispatch'||process.env.GITHUB_RUN_ATTEMPT!=='1'||process.env.GITHUB_REF!=='refs/heads/luna-webgpu-md-integrator-review-20261223'||process.env.HOSTED_EXECUTION_AUTHORIZED!=='true'||! /^[0-9a-f]{40}$/u.test(process.env.EXPECTED_SHA??'')||process.env.EXPECTED_SHA!==process.env.GITHUB_SHA||! /^[0-9a-f-]{36}$/u.test(process.env.PROBE_ID??'')||process.version!=='v24.22.3'||!process.env.GITHUB_TOKEN) fail('HOST_SCOPE');
  const rows=[];
  const selected=new Set(['src/integrators/Integrator.ts','src/integrators/VelocityVerlet.ts','src/shaders/velocityVerlet.wgsl','src/core/SimulationState.ts','src/pair-styles/PairLJCut.ts']);
  for(const [name,blob] of Object.entries(pins).filter(([name])=>selected.has(name))) {
    stage='blob'; status=null;
    const response=await fetch(api+blob,{headers:{Accept:'application/vnd.github+json',Authorization:'Bearer '+process.env.GITHUB_TOKEN,'X-GitHub-Api-Version':'2022-11-28'},redirect:'error',signal:AbortSignal.timeout(15000)});
    status=response.status; if(!response.ok) fail('HTTP');
    const reader=response.body.getReader(); let size=0; const chunks=[];
    try {for(;;){const {value,done}=await reader.read(); if(done) break; size+=value.length; if(size>800000) fail('RESPONSE_LIMIT'); chunks.push(Buffer.from(value));}} finally {await reader.cancel().catch(()=>{});}
    const env=JSON.parse(Buffer.concat(chunks).toString('utf8')); if(env.sha!==blob||env.encoding!=='base64'||typeof env.content!=='string') fail('ENVELOPE');
    const bytes=Buffer.from(env.content,'base64'); if(bytes.length>500000||hash('sha1',Buffer.concat([Buffer.from('blob '+bytes.length+'\0'),bytes]))!==blob) fail('BLOB_IDENTITY');
    stage='metadata'; const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
    rows.push({name,blob,sha256:hash('sha256',bytes),bytes:bytes.length,...apiMetadata(name,text)});
  }
  stage='report'; const output=JSON.stringify({schema:1,kind:'api-metadata-only',commit,sourceCommit:process.env.GITHUB_SHA,runId:process.env.GITHUB_RUN_ID,probeId:process.env.PROBE_ID,rows});
  if(Buffer.byteLength(output)>64000) fail('REPORT_LIMIT');
  if(!process.env.RUNNER_TEMP || rows.length!==selected.size) fail('REPORT_IDENTITY');
  writeFileSync(join(process.env.RUNNER_TEMP,'webgpu-md-integrator-metadata.json'),output+'\n',{flag:'wx'});
  process.stdout.write('WEBGPU_MD_INTEGRATOR_METADATA_WRITTEN\n');
}
try {await inspect();} catch(error) {process.stdout.write('WEBGPU_MD_API_FAILED='+JSON.stringify({stage,status,code:error?.safeCode??'INSPECTION_ERROR'})+'\n');process.exitCode=1;}
