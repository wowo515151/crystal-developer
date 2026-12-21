// First-party metadata-only inspection. Upstream bytes are never imported or executed.
import { createHash } from 'node:crypto';
import { appendFileSync } from 'node:fs';

const commit = 'ae3c7806f6526c3703716b730dac5ac2ab73d612';
const base = 'https://api.github.com/repos/jinzhezenggroup/generativeqc/git/blobs/';
const files = [
  ['app','examples/web/app.mjs','302fbd40d89b3b5dd86e66dc55b16bd2a6e1cc4c',154583],
  ['license','LICENSE','94a9ed024d3859793618152ea559a168bbcbb5e2',35147],
  ['readme','examples/web/README.md','b04bf4a8643cc603c40a78e05cb6919b206a3a20',13024],
  ['headers','examples/web/_headers','81c3500d7ff7ec2d9cd50c46d8bccb2dc310823b',534],
  ['engine','examples/web/engine.mjs','655145df236c5afc16210f44df51fe8d2093abd6',9946],
  ['wasmpkg','examples/web/wasm-package.mjs','594bcd89ff06e81bfd71a2ebcaa9faca6d5be190',7766],
  ['worker','examples/web/worker.mjs','91870e232d2ae92cc08ebcd1a392dd169f02937f',25072],
  ['gpu','examples/web/webgpu.mjs','cfc0cb2d549e36c6a711c7d71dd6cf10c5152d0d',10536],
  ['compute','examples/web/webgpu-compute.mjs','ae4b0ff776589de82438cf71077ddcfeeaad51dc',40725],
  ['orbitals','examples/web/webgpu-orbitals.mjs','f374e36728ad5902cde1c76dbb3a1fb500535ff4',24918],
  ['xc','examples/web/webgpu-xc.mjs','4371ccb05b8f17249cd49f41c90a357f6b05fda1',68827],
];
const hash = (alg,b) => createHash(alg).update(b).digest('hex');
const fail = () => { throw Error('INSPECTION_FAILED'); };
async function blob(sha, size) {
  const res = await fetch(base+sha, { headers: { Accept:'application/vnd.github+json',
    Authorization:'Bearer '+process.env.GITHUB_TOKEN, 'X-GitHub-Api-Version':'2022-11-28' },
    redirect:'error', signal:AbortSignal.timeout(15000) });
  if (!res.ok) fail();
  const reader=res.body.getReader(), chunks=[]; let n=0;
  try { for (;;) { const {value,done}=await reader.read(); if(done) break;
    n+=value.length; if(n>350000) fail(); chunks.push(Buffer.from(value)); } }
  finally { await reader.cancel().catch(()=>{}); }
  const obj=JSON.parse(Buffer.concat(chunks).toString('utf8'));
  if(obj.sha!==sha || obj.encoding!=='base64') fail();
  const b=Buffer.from(obj.content,'base64');
  if(b.length!==size || hash('sha1',Buffer.concat([Buffer.from('blob '+size+'\0'),b]))!==sha) fail();
  return new TextDecoder('utf-8',{fatal:true}).decode(b);
}
function exportsMetadata(s) {
  // Bounded structural metadata only; no source lines, bodies or literals.
  const found=[];
  const re=/\bexport\s+(?:async\s+)?function\s+([A-Za-z][A-Za-z0-9_]{0,27})\s*\(([^)]{0,180})\)/gu;
  for(const m of s.matchAll(re)) {
    const args=m[2].trim()?m[2].split(',').map(x=>x.trim().match(/^([A-Za-z][A-Za-z0-9_]{0,13})(?:\s*=.*)?$/u)?.[1]??'_'):[];
    const item=m[1]+'('+args.slice(0,3).join(',')+(args.length>3?',more':'')+')';
    if(!found.includes(item)) found.push(item);
    if(found.length>24) fail();
  }
  return Array.from({length:8},(_,i)=>found.slice(i*3,i*3+3).join(';')||'NONE');
}
function usage(s) {
  const terms=['webgpu.mjs','webgpu-compute.mjs','webgpu-orbitals.mjs','webgpu-xc.mjs',
    'angstrom','bohr','hartree','electronvolt','Float32Array','Float64Array','dispatchWorkgroups','mapAsync'];
  return terms.filter(t=>s.toLowerCase().includes(t.toLowerCase())).join(',')||'NONE';
}
function signals(s) {
  // Emit only fixed vocabulary. No upstream source, arbitrary identifiers or text.
  const known=new Set(['./webgpu.mjs','./webgpu-compute.mjs','./webgpu-orbitals.mjs',
    './webgpu-xc.mjs','./worker.mjs','./engine.mjs','./wasm-package.mjs']);
  const pattern=/(?:\b(?:import|export)\s+(?:[^;'"\n]{0,600}?\s+from\s*)?|\bimport\s*\(\s*)['"]([^'"\r\n]{1,180})['"]/gu;
  const imports=new Set();
  for(const m of s.matchAll(pattern)) imports.add(known.has(m[1])?m[1].slice(2):'OTHER');
  const terms=['requestAdapter','requestDevice','createShaderModule','createComputePipeline','dispatchWorkgroups',
    'mapAsync','SharedArrayBuffer','PTHREAD','WebAssembly','fetch','Worker','Float64Array','Float32Array'];
  return { imports:[...imports].sort().join(',')||'NONE', signals:terms.filter(t=>s.includes(t)).join(',')||'NONE' };
}
try {
  if(process.env.GITHUB_ACTIONS!=='true' || process.env.GITHUB_REPOSITORY!=='wowo515151/crystal-developer'
    || process.env.GITHUB_EVENT_NAME!=='workflow_dispatch' || process.env.GITHUB_RUN_ATTEMPT!=='1'
    || process.env.GITHUB_REF!=='refs/heads/main' || process.env.HOSTED_EXECUTION_AUTHORIZED!=='true'
    || !/^[0-9a-f]{40}$/.test(process.env.EXPECTED_SHA??'') || process.env.EXPECTED_SHA!==process.env.GITHUB_SHA
    || !/^[0-9a-f-]{36}$/.test(process.env.PROBE_ID??'') || process.version!=='v24.22.3'
    || !process.env.GITHUB_TOKEN || !process.env.GITHUB_OUTPUT) fail();
  const result=[];
  for(const [key,path,sha,size] of files.filter(([key])=>['app','engine','worker','gpu','compute','orbitals','xc'].includes(key))) {
    const s=await blob(sha,size);
    const v=signals(s);
    // Only fixed-vocabulary strings are written to the Actions output channel.
    if(['gpu','compute','orbitals','xc'].includes(key)) {
      const groups=exportsMetadata(s);
      groups.forEach((v,i)=>result.push(key+'-fn'+i+'='+v));
    }
    result.push(key+'-usage='+usage(s),key+'-imports='+v.imports);
  }
  result.push('commit='+commit);
  appendFileSync(process.env.GITHUB_OUTPUT,result.join('\n')+'\n');
} catch { process.exitCode=1; }
