// GitHub-hosted, inert source inspection of the FEAScript GPU path.
import {createHash} from 'node:crypto';
import {appendFileSync} from 'node:fs';
const base='https://api.github.com/repos/FEAScript/FEAScript-core/';
const check=v=>{if(!v) throw Error('INSPECTION_FAILED');};
const hash=b=>createHash('sha1').update(b).digest('hex');
async function get(path,limit) {
  const r=await fetch(base+path,{headers:{Accept:'application/vnd.github+json',
    Authorization:'Bearer '+process.env.GITHUB_TOKEN,'X-GitHub-Api-Version':'2022-11-28'},
    redirect:'error',signal:AbortSignal.timeout(15000)});
  check(r.ok);const reader=r.body.getReader(), chunks=[];let n=0;
  try {for(;;){const x=await reader.read();if(x.done)break;n+=x.value.length;check(n<=limit);chunks.push(Buffer.from(x.value));}}
  finally {await reader.cancel().catch(()=>{});}
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
try {
  check(process.env.GITHUB_ACTIONS==='true' && process.env.GITHUB_REPOSITORY==='wowo515151/crystal-developer' &&
    process.env.GITHUB_EVENT_NAME==='workflow_dispatch' && process.env.GITHUB_REF==='refs/heads/main' &&
    process.env.GITHUB_RUN_ATTEMPT==='1' && process.env.HOSTED_EXECUTION_AUTHORIZED==='true' &&
    /^[0-9a-f]{40}$/.test(process.env.EXPECTED_SHA??'') && process.env.EXPECTED_SHA===process.env.GITHUB_SHA &&
    /^[0-9a-f-]{36}$/.test(process.env.PROBE_ID??'') && process.env.GITHUB_TOKEN && process.env.GITHUB_OUTPUT &&
    process.version==='v24.22.3');
  const commit=await get('commits/0.3.1',100000);
  check(/^083fc8c[0-9a-f]{33}$/.test(commit.sha) && /^[0-9a-f]{40}$/.test(commit.commit.tree.sha));
  const tree=await get('git/trees/'+commit.commit.tree.sha+'?recursive=1',4000000);
  check(tree.sha===commit.commit.tree.sha && tree.truncated===false);
  const files=tree.tree.filter(f=>f.type==='blob' && (['LICENSE','package.json'].includes(f.path) ||
    /^src\/[A-Za-z0-9_/-]*(?:gpu|jacobi|taichi|worker|model)[A-Za-z0-9_/-]*\.js$/i.test(f.path)));
  check(files.length>2 && files.length<=16);
  const outputs=['commit='+commit.sha,'tree='+tree.sha,'count='+files.length];let total=0;
  const terms=['solveAsync','jacobi-gpu','taichi','Taichi','Worker','requestAdapter','Float32Array',
    'Float64Array','importScripts','fetch','new URL','maxIterations','tolerance','WebGPU','postMessage'];
  for(const [i,f] of files.entries()){
    check(/^[A-Za-z0-9_/-]+(?:\.[A-Za-z0-9_-]+)?$/.test(f.path) && /^[0-9a-f]{40}$/.test(f.sha) && f.size>0 && f.size<=250000);
    total+=f.size;check(total<=1000000);
    const b=await get('git/blobs/'+f.sha,400000);
    check(b.sha===f.sha && b.encoding==='base64');
    const bytes=Buffer.from(b.content,'base64');
    check(bytes.length===f.size && hash(Buffer.concat([Buffer.from('blob '+f.size+'\0'),bytes]))===f.sha);
    const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes);
    outputs.push('file'+i+'='+f.path+'_'+f.sha,'signals'+i+'='+(terms.filter(t=>text.includes(t)).join(',')||'NONE'));
  }
  appendFileSync(process.env.GITHUB_OUTPUT,outputs.join('\n')+'\n');
} catch {process.exitCode=1;}
