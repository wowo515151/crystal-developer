// Hosted-only structural inspection. Upstream source is never imported or written.
import { createHash } from 'node:crypto';
import { appendFileSync } from 'node:fs';

const commit = '9819f386fe5f46a82bf6292ea4f1a59db52bb450';
const base = 'https://api.github.com/repos/FEAScript/FEAScript-core/';
const check = (v, code) => { if (!v) throw Error(code); };
const hash = (alg, b) => createHash(alg).update(b).digest('hex');
const emit = obj => appendFileSync(process.env.GITHUB_OUTPUT,
  Object.entries(obj).map(([k,v]) => `${k}=${v}`).join('\n') + '\n');
async function get(path, limit) {
  const r = await fetch(base + path, {headers:{Accept:'application/vnd.github+json',
    Authorization:'Bearer '+process.env.GITHUB_TOKEN, 'X-GitHub-Api-Version':'2022-11-28'},
    redirect:'error', signal:AbortSignal.timeout(15000)});
  check(r.ok && r.body, 'HTTP');
  const reader=r.body.getReader(), chunks=[]; let length=0;
  try { for (;;) { const {value,done}=await reader.read(); if(done) break;
    length+=value.length; check(length<=limit,'SIZE'); chunks.push(Buffer.from(value)); } }
  finally { await reader.cancel().catch(()=>{}); }
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
}
async function tree() {
  const c=await get('commits/'+commit,100000);
  check(c.sha===commit && /^[0-9a-f]{40}$/.test(c.commit.tree.sha),'COMMIT');
  const t=await get('git/trees/'+c.commit.tree.sha+'?recursive=1',4000000);
  check(t.sha===c.commit.tree.sha && t.truncated===false,'TREE');
  return t;
}
function selected(t) {
  return t.tree.filter(f=>f.type==='blob' && (['LICENSE','package.json','src/index.js','src/FEAScript.js'].includes(f.path)
    || /^src\/[A-Za-z0-9_/-]*(?:gpu|taichi|jacobi|worker|solver|heatConduction)[A-Za-z0-9_/-]*\.js$/i.test(f.path)))
    .sort((a,b)=>a.path.localeCompare(b.path,'en'));
}
async function blob(f) {
  check(/^[A-Za-z0-9_/-]+(?:\.[A-Za-z0-9_-]+)?$/.test(f.path) && /^[0-9a-f]{40}$/.test(f.sha)
    && f.size>0 && f.size<=250000,'BLOB_PROFILE');
  const b=await get('git/blobs/'+f.sha,400000);
  check(b.sha===f.sha && b.encoding==='base64','BLOB_ID');
  const bytes=Buffer.from(b.content,'base64');
  check(bytes.length===f.size && hash('sha1',Buffer.concat([Buffer.from('blob '+f.size+'\0'),bytes]))===f.sha,'BLOB_HASH');
  return new TextDecoder('utf-8',{fatal:true}).decode(bytes);
}
async function inspectAssets(t) {
  const files=t.tree.filter(f=>f.type==='blob' && (
    ['src/vendor/taichi.esm.js','src/vendor/comlink.mjs'].includes(f.path) ||
    /^dist\/[A-Za-z0-9_./-]+\.(?:m?js|wasm)$/i.test(f.path) ||
    /^src\/vendor\/[A-Za-z0-9_./-]*(?:license|notice|copyright)[A-Za-z0-9_./-]*$/i.test(f.path)))
    .sort((a,b)=>a.path.localeCompare(b.path,'en'));
  check(files.length>=2 && files.length<=12,'PROFILE');
  const out={status:'ASSETS_IDENTIFIED',commit,tree:t.sha,count:files.length};
  const total=files.reduce((a,f)=>a+f.size,0);
  const readable=total<=32000000 && files.every(f=>f.size>0 && f.size<=16000000);
  out.inspection=readable?'BOUNDED':'METADATA_ONLY_SIZE';
  for(const [i,f] of files.entries()) {
    check(/^[A-Za-z0-9_/-]+(?:\.[A-Za-z0-9_-]+)+$/.test(f.path) && /^[0-9a-f]{40}$/.test(f.sha),'BLOB_PROFILE');
    const k=String(i).padStart(2,'0');
    out['file'+k]=f.path+'_'+f.sha+'_'+f.size;
    if(!readable) { out['signals'+k]='SIZE_LIMIT'; continue; }
    const b=await get('git/blobs/'+f.sha,22000000);
    check(b.sha===f.sha && b.encoding==='base64','BLOB_ID');
    const bytes=Buffer.from(b.content,'base64');
    check(bytes.length===f.size && hash('sha1',Buffer.concat([Buffer.from('blob '+f.size+'\0'),bytes]))===f.sha,'BLOB_HASH');
    out['digest'+k]=hash('sha256',bytes);
    if(/\.wasm$/i.test(f.path)) {out['signals'+k]='WASM_BINARY';continue;}
    const s=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
    const terms=['Taichi','WebAssembly','wasm','data:application/wasm','base64,','fetch(',
      'importScripts','new Worker','SharedArrayBuffer','requestAdapter','requestDevice',
      'dispatchWorkgroups','import(','new Function','eval(','Apache License','MIT License','SPDX-License-Identifier'];
    out['signals'+k]=terms.filter(x=>s.includes(x)).join(',')||'NONE';
  }
  emit(out);
}
async function inspectLoaders(t) {
  const pins=[
    ['dist/feascript.esm.js','c55ff3a089a9466f35f53ddbd6553a18604b8b63'],
    ['dist/feascript-worker.esm.js','3f823c09bbfe3279f56c4ae53c4955577cee42ce'],
    ['src/solvers/webgpuJacobiSolver.js','f34de5f9f99f0cc513bec718382307d7965efee0'],
    ['src/workers/webgpuWorker.js','4ef87bc3ef2211e54f92a88f5e63c0eb25fcc27e'],
    ['src/vendor/taichi.esm.js','2efa091584a64270c728487a9d782682703aa015']];
  const out={status:'LOADERS_IDENTIFIED',commit,tree:t.sha};
  for(const [i,[path,sha]] of pins.entries()) {
    const f=t.tree.find(x=>x.type==='blob' && x.path===path && x.sha===sha);
    check(f && f.size>0 && f.size<=4000000,'BLOB_PROFILE');
    const b=await get('git/blobs/'+sha,5500000);
    check(b.sha===sha && b.encoding==='base64','BLOB_ID');
    const bytes=Buffer.from(b.content,'base64');
    check(bytes.length===f.size && hash('sha1',Buffer.concat([Buffer.from('blob '+f.size+'\0'),bytes]))===sha,'BLOB_HASH');
    const s=new TextDecoder('utf-8',{fatal:true}).decode(bytes), k=String(i).padStart(2,'0');
    const d=describe(s);
    const refs=['taichi.esm.js','taichi.js','feascript-worker.esm.js','webgpuWorker.js','comlink.mjs',
      'wasmBinaryFile','wasmBinary','locateFile','import.meta.url','data:application','new Function','eval(',
      'FEAScriptModel','setGeometry','setMeshConfig','setModelConfig','solveAsync','jacobi-gpu','heatConduction',
      'addToKernelScope','archs.webgpu','dispatchWorkgroups','postMessage'];
    out['file'+k]=path+'_'+sha;
    out['imports'+k]=d.imports;
    out['counts'+k]=`dynamic${d.dynamic}_unknown${d.unknown}`;
    out['signals'+k]=refs.filter(x=>s.includes(x)).join(',')||'NONE';
  }
  emit(out);
}
async function inspectWorkerTargets(t) {
  const pins=[
    ['dist/feascript.esm.js','c55ff3a089a9466f35f53ddbd6553a18604b8b63'],
    ['dist/feascript-worker.esm.js','3f823c09bbfe3279f56c4ae53c4955577cee42ce'],
    ['src/solvers/linearSystemSolver.js','41a4dcc613f00b3ab16d43174dac094b2424864f'],
    ['src/solvers/webgpuJacobiSolver.js','f34de5f9f99f0cc513bec718382307d7965efee0'],
    ['src/workers/webgpuWorker.js','4ef87bc3ef2211e54f92a88f5e63c0eb25fcc27e']];
  const out={status:'TARGETS_IDENTIFIED',commit,tree:t.sha};
  const safe=v=>/^(?:\.{1,2}\/|[A-Za-z0-9_@])[A-Za-z0-9_./@-]{0,100}$/.test(v)?v:'OTHER';
  for(const [i,[path,sha]] of pins.entries()) {
    const f=t.tree.find(x=>x.type==='blob' && x.path===path && x.sha===sha);
    check(f && f.size>0 && f.size<=400000,'BLOB_PROFILE');
    const b=await get('git/blobs/'+sha,600000);
    check(b.sha===sha && b.encoding==='base64','BLOB_ID');
    const bytes=Buffer.from(b.content,'base64');
    check(bytes.length===f.size && hash('sha1',Buffer.concat([Buffer.from('blob '+f.size+'\0'),bytes]))===sha,'BLOB_HASH');
    const s=new TextDecoder('utf-8',{fatal:true}).decode(bytes), k=String(i).padStart(2,'0');
    const urls=[...new Set([...s.matchAll(/new\s+URL\s*\(\s*['"]([^'"\r\n]{1,120})['"]/gu)].map(m=>safe(m[1])))];
    const imports=[...new Set([...s.matchAll(/\bimport\s*\(\s*['"]([^'"\r\n]{1,120})['"]/gu)].map(m=>safe(m[1])))];
    const workers=[...s.matchAll(/new\s+Worker\s*\(\s*([^\r\n]{0,120})/gu)].map(m=>
      /^new\s+URL\s*\(/.test(m[1])?'URL':/^URL\.createObjectURL/.test(m[1])?'BLOB':/^['"]/.test(m[1])?'LITERAL':'VARIABLE');
    const pack=a=>a.join(',').length<=180?(a.join(',')||'NONE'):'OVERFLOW';
    out['file'+k]=path+'_'+sha; out['urls'+k]=pack(urls); out['imports'+k]=pack(imports);
    out['workers'+k]=pack([...new Set(workers)]);
  }
  emit(out);
}
function describe(s) {
  const specs=new Set(); let unknown=0;
  const re=/(?:\b(?:import|export)\s+(?:[^'";]{0,900}?\bfrom\s*)?|\bimport\s*\(\s*)['"]([^'"\r\n]{1,100})['"]/gu;
  for(const m of s.matchAll(re)) {
    if (/^(?:\.{1,2}\/|@?[A-Za-z0-9_])[A-Za-z0-9_./@-]{0,99}$/.test(m[1])) specs.add(m[1]);
    else unknown++;
  }
  const imports=[...specs].sort().join(',')||'NONE';
  const terms=['solveAsync','jacobi-gpu','taichi.js','Taichi','Worker','WebGPU','requestAdapter',
    'dispatchWorkgroups','postMessage','importScripts','SharedArrayBuffer','fetch'];
  return {imports:imports.length<=180?imports:'OVERFLOW', unknown,
    signals:terms.filter(x=>s.includes(x)).join(',')||'NONE',
    dynamic:(s.match(/\bimport\s*\(/gu)||[]).length};
}
try {
  check(process.env.GITHUB_ACTIONS==='true' && process.env.GITHUB_REPOSITORY==='wowo515151/crystal-developer'
    && process.env.GITHUB_EVENT_NAME==='workflow_dispatch' && process.env.GITHUB_REF==='refs/heads/main'
    && process.env.GITHUB_RUN_ATTEMPT==='1' && process.env.HOSTED_EXECUTION_AUTHORIZED==='true'
    && /^[0-9a-f]{40}$/.test(process.env.EXPECTED_SHA??'') && process.env.EXPECTED_SHA===process.env.GITHUB_SHA
    && /^[0-9a-f-]{36}$/.test(process.env.PROBE_ID??'') && process.env.GITHUB_TOKEN && process.env.GITHUB_OUTPUT
    && process.version==='v24.22.3','HOST');
  const t=await tree();
  if(process.argv[2]==='assets') {await inspectAssets(t);}
  else if(process.argv[2]==='loaders') {await inspectLoaders(t);}
  else if(process.argv[2]==='targets') {await inspectWorkerTargets(t);}
  else {
  const files=selected(t);
  check(files.length>2 && files.length<=48 && files.reduce((a,f)=>a+f.size,0)<=4000000,'PROFILE');
  if(process.argv[2]==='tree') {
    emit({status:'TREE_VERIFIED',commit,tree:t.sha,count:files.length,
      browserBundles:t.tree.filter(f=>f.type==='blob' && /^(?:dist|build)\/.*\.(?:m?js|wasm)$/i.test(f.path)).length});
  } else {
    check(process.argv[2]==='inspect','MODE');
    const out={status:'BLOBS_VERIFIED',commit,tree:t.sha,count:files.length};
    for(const [i,f] of files.entries()) {
      const s=await blob(f), k=String(i).padStart(2,'0');
      out['file'+k]=f.path+'_'+f.sha;
      const d=describe(s);
      out['imports'+k]=d.imports; out['signals'+k]=d.signals;
      out['counts'+k]=`dynamic${d.dynamic}_unknown${d.unknown}`;
      if(f.path==='package.json') {
        const p=JSON.parse(s);
        check(p.version==='0.4.0' && p.license==='MIT','PACKAGE');
        const deps=Object.entries({...p.dependencies,...p.devDependencies}).filter(([n])=>n==='taichi.js');
        check(deps.length===1 && /^\^?\d+\.\d+\.\d+$/.test(deps[0][1]),'TAICHI_DECLARATION');
        out.package='0.4.0_MIT_taichi.js_'+deps[0][1];
      }
    }
    emit(out);
  }
  }
} catch (error) {
  const codes=new Set(['HOST','HTTP','SIZE','COMMIT','TREE','BLOB_PROFILE','BLOB_ID','BLOB_HASH',
    'PROFILE','MODE','PACKAGE','TAICHI_DECLARATION']);
  if(process.env.GITHUB_OUTPUT) emit({status:'FAILED_'+(codes.has(error?.message)?error.message:'UNKNOWN')});
  process.exitCode=1;
}
