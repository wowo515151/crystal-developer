import { validateSolverResult } from '../../../dataviewer/solvers/adapter-contract.mjs';
import { webgpuMdInputIdentity } from '../../../dataviewer/solvers/adapters/webgpu-md-lj-contract.mjs';
import { input, reference } from '../../../solver-pipeline/webgpu-md-runtime/fixture-coverage.mjs';

const check=(ok,code)=>{if(!ok) throw Error(code);};
const allowed=new Set(['DEFAULT','OPT_IN','INPUT','COMPUTE','BINDING','REFERENCE','INVALID','OTHER']);
let code='OTHER';
let frame;
async function until(test,ms=30000) {
  const end=performance.now()+ms;
  while(performance.now()<end) {
    try {const value=test();if(value)return value;} catch {}
    await new Promise(r=>setTimeout(r,50));
  }
  throw Error(code);
}
try {
  frame=document.createElement('iframe');document.body.append(frame);
  const id='webgpu-md-lj-shifted', page='/dataviewer/solvers/index.html?solver='+id;
  const doc=()=>frame.contentDocument;
  code='DEFAULT';frame.src=page;
  await until(()=>doc()?.querySelector('#solver-state')?.textContent==='NOT AVAILABLE');
  check(doc().querySelector('#run-button').disabled,'DEFAULT');
  code='OPT_IN';frame.src=page+'&optIn=webgpu-md';
  await until(()=>doc()?.querySelector('#solver-title')?.textContent==='WebGPU-MD · shifted Lennard-Jones'
    && !doc().querySelector('#run-button').disabled);
  code='INPUT';const field=doc().querySelector('#input-json');
  field.value=JSON.stringify(input);field.dispatchEvent(new Event('input',{bubbles:true}));
  code='COMPUTE';doc().querySelector('#run-button').click();
  await until(()=>doc()?.querySelector('#run-status')?.textContent==='Run completed.',45000);
  const result=validateSolverResult(JSON.parse(doc().querySelector('#raw-output').textContent));
  code='BINDING';const v=result.shiftedLJ, hash=await webgpuMdInputIdentity(input);
  check(v?.inputSHA256===hash && v.sourceId===input.sourceId && v.runtime.engine==='webgpu-md'
    && v.runtime.commit==='f18e180488b6b8512ae8f858100e9d57248fe944'
    && v.runtime.adapter.fallback===true && /swiftshader/i.test(Object.values(v.runtime.adapter).join(' '))
    && result.metrics[0].value===v.energy,'BINDING');
  code='REFERENCE';const ref=reference();
  check(Math.abs(v.energy-ref.energy)<=0.00002 && v.forces.length===ref.forces.length
    && v.forces.every((f,i)=>f.id===ref.forces[i].id && f.xyz.every((x,j)=>Math.abs(x-ref.forces[i].xyz[j])<=0.00005)), 'REFERENCE');
  code='INVALID';field.value=JSON.stringify({...input,units:'angstrom'});
  field.dispatchEvent(new Event('input',{bubbles:true}));doc().querySelector('#run-button').click();
  await until(()=>doc()?.querySelector('#run-status')?.textContent.startsWith('Run failed:'));
  code='PASS';
} catch(error) {
  if(!allowed.has(code))code='OTHER';
} finally {frame?.remove();}
await fetch('/__webgpu_md_result',{method:'POST',headers:{'content-type':'application/json',
  'x-probe-nonce':new URL(location.href).searchParams.get('nonce')},body:JSON.stringify({code})});
