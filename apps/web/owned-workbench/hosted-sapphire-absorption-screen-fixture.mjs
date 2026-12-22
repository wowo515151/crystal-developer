import {createSapphireAbsorptionExample} from './sapphire-absorption-example.mjs';
let checks=0,phase='BOOT';const check=c=>{if(!c)throw Error('CHECK');++checks;};
async function wait(test){const until=performance.now()+15000;while(!test()){if(performance.now()>until)throw Error('TIMEOUT');await new Promise(r=>setTimeout(r,15));}}
let report;
try{
 const panel=document.getElementById('sapphire-absorption-panel'),el=k=>panel?.querySelector('[data-'+k+']');
 await wait(()=>el('estimate'));el('example').click();
 const set=v=>{el('request').value=JSON.stringify(v);el('request').dispatchEvent(new Event('input',{bubbles:true}));};
 phase='CASES';const rows=[];
 const cases=[['reference','pass'],['absorption-fail','fail'],['missing','unknown'],['wrong-frequency','unknown'],
  ['wrong-polarization','unknown'],['convention','unknown'],['bounds','unknown'],['geometry','unknown'],['required','unknown']];
 for(const [kind,status] of cases){
  const request=createSapphireAbsorptionExample();
  if(kind==='absorption-fail')request.samples[0].ordinary.record.value.value.value=0.02;
  if(kind==='missing')request.samples[0].ordinary=null;
  if(kind==='wrong-frequency')request.samples[0].ordinary.record.conditions.frequency.value*=1.1;
  if(kind==='wrong-polarization')request.samples[0].ordinary.record.conditions.direction='electric-parallel-to-c';
  if(kind==='convention')request.samples[0].ordinary.convention='decadic-intensity';
  if(kind==='bounds')request.uncertaintyPolicy='require-bounds';
  if(kind==='geometry')request.geometry='unspecified';
  if(kind==='required')request.required=['damage','continuous-band'];
  set(request);el('estimate').click();await wait(()=>el('status').textContent.startsWith('Sapphire absorption screen:'));
  const row=JSON.parse(el('result').textContent);check(row.status===status&&!row.qualification);
  const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(row)));
  rows.push(Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join(''));
 }
 phase='BOUNDS';const bad=createSapphireAbsorptionExample();bad.samples[0].wavelengthNm=0;set(bad);el('estimate').click();
 await wait(()=>el('status').textContent.includes('unavailable'));check(el('result').textContent==='');
 phase='CANCEL';set(createSapphireAbsorptionExample());el('estimate').click();el('cancel').click();
 await new Promise(r=>setTimeout(r,30));check(el('result').textContent===''&&el('status').textContent.includes('cancelled'));
 phase='CHANGE';el('estimate').click();set(createSapphireAbsorptionExample());
 await new Promise(r=>setTimeout(r,30));check(el('result').textContent===''&&el('status').textContent.includes('changed'));
 report={ok:true,checks,rows};
}catch{report={ok:false,phase};}
const nonce=new URL(location.href).searchParams.get('nonce');
await fetch('/__sapphire_absorption_screen_result',{method:'POST',headers:{'content-type':'application/json','x-fixture-nonce':nonce},body:JSON.stringify(report)});
