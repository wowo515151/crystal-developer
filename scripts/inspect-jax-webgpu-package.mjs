// Report only pinned package identities and fixed structural signals.
import { appendFileSync } from 'node:fs';
import { readJaxPackage, digest, jaxIntegrity } from './jax-webgpu-package.mjs';
const check=(v,c)=>{if(!v)throw Error(c);};
const emit=o=>appendFileSync(process.env.GITHUB_OUTPUT,Object.entries(o).map(([k,v])=>`${k}=${v}`).join('\n')+'\n');
try {
  check(process.env.GITHUB_ACTIONS==='true' && process.env.GITHUB_REPOSITORY==='wowo515151/crystal-developer'
    && process.env.GITHUB_REF==='refs/heads/main' && process.env.GITHUB_RUN_ATTEMPT==='1'
    && process.env.GITHUB_EVENT_NAME==='workflow_dispatch' && process.env.HOSTED_EXECUTION_AUTHORIZED==='true'
    && /^[0-9a-f]{40}$/.test(process.env.EXPECTED_SHA??'') && process.env.EXPECTED_SHA===process.env.GITHUB_SHA
    && /^[0-9a-f-]{36}$/.test(process.env.PROBE_ID??'') && process.env.GITHUB_OUTPUT
    && process.version==='v24.22.3','HOST');
  const files=await readJaxPackage();
  const out={status:'PACKAGE_VERIFIED',version:'0.1.30',count:files.size,integrity:jaxIntegrity};
  for(const [[name,bytes],i] of [...files.entries()].map((x,i)=>[x,i])) {
    check(/^[A-Za-z0-9_./-]{1,100}$/.test(name),'NAME');
    const k=String(i).padStart(2,'0'); out['file'+k]=name+'_'+bytes.length+'_'+digest(bytes);
  }
  const s=files.get('dist/index.js').toString('utf8');
  const terms=['webgpu','requestAdapter','requestDevice','dispatchWorkgroups','WebAssembly','new Worker',
    'solve','cholesky','defaultDevice','devicePut','import.meta.url','new Function'];
  out.signals=terms.filter(x=>s.includes(x)).join(',')||'NONE';
  out.dynamic=String((s.match(/\bimport\s*\(/gu)||[]).length);
  emit(out);
} catch(error) {
  const allowed=new Set(['HOST','HTTP','SIZE','INTEGRITY','TAR_PATH','TAR_SIZE','TAR_COUNT','PACKAGE','NAME']);
  if(process.env.GITHUB_OUTPUT) emit({status:'FAILED_'+(allowed.has(error?.message)?error.message:'UNKNOWN')});
  process.exitCode=1;
}
