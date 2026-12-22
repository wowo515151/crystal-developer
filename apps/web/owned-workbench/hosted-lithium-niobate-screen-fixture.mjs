import {createLithiumScreenExample} from './lithium-niobate-screen-example.mjs';
let checks=0,phase='BOOT';const check=c=>{if(!c)throw Error('CHECK');++checks;};
async function wait(test){const until=performance.now()+15000;while(!test()){if(performance.now()>until)throw Error('TIMEOUT');await new Promise(r=>setTimeout(r,15));}}
let report;
try{
 const panel=document.getElementById('lithium-niobate-screen-panel'),el=k=>panel?.querySelector('[data-'+k+']');
 await wait(()=>el('estimate'));el('example').click();
 const set=v=>{el('request').value=JSON.stringify(v);el('request').dispatchEvent(new Event('input',{bubbles:true}));};
 phase='CASES';const rows=[];
 const cases=[['reference','pass'],['window','fail'],['frequency','unknown'],['boundary','unknown'],
  ['tensor','unknown'],['bounds','unknown'],['hot','fail'],['signed','pass']];
 for(const [kind,status] of cases){
  const request=createLithiumScreenExample();
  if(kind==='window')request.windows.e33Cm2={min:2,max:3};
  if(kind==='frequency')request.frequencyHz=1000;
  if(kind==='boundary')request.boundary='stress-free';
  if(kind==='tensor')request.required=['full-tensor','breakdown'];
  if(kind==='bounds')request.uncertaintyPolicy='require-bounds';
  if(kind==='hot')request.temperatureC=900;
  if(kind==='signed'){request.strain3=-0.0001;request.windows.displacementCm2={min:-0.001,max:0};}
  set(request);el('estimate').click();await wait(()=>el('status').textContent.startsWith('LiNbO3 source-fit screen:'));
  const row=JSON.parse(el('result').textContent);check(row.status===status&&!row.qualification);
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(row)));
  rows.push(Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join(''));
 }
 phase='BOUNDS';const bad=createLithiumScreenExample();bad.frequencyHz=0;set(bad);el('estimate').click();
 await wait(()=>el('status').textContent.includes('unavailable'));check(el('result').textContent==='');
 phase='CANCEL';set(createLithiumScreenExample());el('estimate').click();el('cancel').click();
 await new Promise(r=>setTimeout(r,30));check(el('result').textContent===''&&el('status').textContent.includes('cancelled'));
 phase='CHANGE';el('estimate').click();set(createLithiumScreenExample());
 await new Promise(r=>setTimeout(r,30));check(el('result').textContent===''&&el('status').textContent.includes('changed'));
 report={ok:true,checks,rows};
}catch{report={ok:false,phase};}
const nonce=new URL(location.href).searchParams.get('nonce');
await fetch('/__lithium_niobate_screen_result',{method:'POST',headers:{'content-type':'application/json','x-fixture-nonce':nonce},body:JSON.stringify(report)});
