import {createSyntheticHeatSpreaderExample} from './heat-spreader-example.mjs';
let checks=0,phase='BOOT';const check=c=>{if(!c)throw Error('CHECK');++checks;};
async function wait(test){const until=performance.now()+15000;while(!test()){if(performance.now()>until)throw Error('TIMEOUT');await new Promise(r=>setTimeout(r,15));}}
let report;
try{
 const panel=document.getElementById('heat-spreader-panel'),el=k=>panel?.querySelector('[data-'+k+']');
 await wait(()=>el('estimate'));el('example').click();
 if(JSON.stringify(JSON.parse(el('request').value))!==JSON.stringify(createSyntheticHeatSpreaderExample()))throw Error('EXAMPLE');
 const set=v=>{el('request').value=JSON.stringify(v);el('request').dispatchEvent(new Event('input',{bubbles:true}));};
 phase='CASES';const rows=[];
 const cases=[['reference','pass'],['mismatch','fail'],['missing','unknown'],['temperature','unknown'],
  ['subject','unknown'],['bounds','unknown'],['geometry','unknown'],['negative','pass']];
 for(const [kind,status] of cases){
  const request=createSyntheticHeatSpreaderExample();
  if(kind==='mismatch')request.expansion.maxMismatch.value=1e-6;
  if(kind==='missing')request.expansion.interface.evidence=null;
  if(kind==='temperature')request.expansion.interface.conditions.temperature.value=301;
  if(kind==='subject')request.expansion.interface.evidence.subject.id='fixture:other';
  if(kind==='bounds')request.thermal.uncertaintyPolicy='require-bounds';
  if(kind==='geometry')request.thermal.geometry=null;
  if(kind==='negative'){request.expansion.substrate.evidence.value.value.value=-1e-6;request.expansion.interface.evidence.value.value.value=1e-6;}
  set(request);el('estimate').click();await wait(()=>el('status').textContent.startsWith('Declared heat-spreader screen:'));
  const row=JSON.parse(el('result').textContent);
  check(row.status===status&&!row.qualification);
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(row)));
  rows.push(Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join(''));
 }
 phase='BOUNDS';const bad=createSyntheticHeatSpreaderExample();bad.expansion.maxMismatch.value=-1;set(bad);el('estimate').click();
 await wait(()=>el('status').textContent.includes('unavailable'));check(el('result').textContent==='');
 phase='CANCEL';set(createSyntheticHeatSpreaderExample());el('estimate').click();el('cancel').click();
 await new Promise(r=>setTimeout(r,30));check(el('result').textContent===''&&el('status').textContent.includes('cancelled'));
 phase='CHANGE';el('estimate').click();set(createSyntheticHeatSpreaderExample());
 await new Promise(r=>setTimeout(r,30));check(el('result').textContent===''&&el('status').textContent.includes('changed'));
 report={ok:true,checks,rows};
}catch{report={ok:false,phase};}
const nonce=new URL(location.href).searchParams.get('nonce');
await fetch('/__heat_spreader_screen_result',{method:'POST',headers:{'content-type':'application/json','x-fixture-nonce':nonce},body:JSON.stringify(report)});
