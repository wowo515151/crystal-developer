import { createSyntheticThermalSubstrateExample } from './thermal-substrate-example.mjs';
let checks=0,phase='BOOT';
const check=c=>{if(!c)throw Error('CHECK');++checks;};
async function wait(test){const until=performance.now()+15000;while(!test()){if(performance.now()>until)throw Error('TIMEOUT');await new Promise(r=>setTimeout(r,15));}}
let report;
try {
  const panel=document.getElementById('thermal-substrate-screen-panel'),el=k=>panel?.querySelector('[data-'+k+']');
  await wait(()=>el('estimate')); el('example').click();
  if(JSON.stringify(JSON.parse(el('request').value))!==JSON.stringify(createSyntheticThermalSubstrateExample()))throw Error('EXAMPLE');
  const set=value=>{el('request').value=JSON.stringify(value);el('request').dispatchEvent(new Event('input',{bubbles:true}));};
  phase='CASES';const rows=[];
  const cases=[['reference','pass','pass','known'],['thermal-fail','fail','fail','known'],['missing-insulation','unknown','pass','known'],
    ['wrong-form','unknown','unknown','unknown'],['bounds','unknown','unknown','known'],['strength','unknown','pass','known'],['geometry-mismatch','pass','pass','unknown']];
  for(const [kind,status,thermal,resistance] of cases){
    const request=createSyntheticThermalSubstrateExample();
    if(kind==='thermal-fail')request.thermal.minimum.value=25;
    if(kind==='missing-insulation')request.insulation.evidence=null;
    if(kind==='wrong-form')request.thermal.evidence.conditions.form='powder';
    if(kind==='bounds')request.uncertaintyPolicy='require-bounds';
    if(kind==='strength')request.additionalRequiredGates=['strength'];
    if(kind==='geometry-mismatch')request.geometry.direction='x';
    set(request);el('estimate').click();await wait(()=>el('status').textContent.startsWith('Declared thermal screen:'));
    const row=JSON.parse(el('result').textContent);
    check(row.status===status && row.thermal.status===thermal && row.resistance.status===resistance && !Object.values(row.qualifications).some(Boolean));
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(row)));
    rows.push(Array.from(new Uint8Array(digest),v=>v.toString(16).padStart(2,'0')).join(''));
  }
  phase='BOUNDS';const bad=createSyntheticThermalSubstrateExample();bad.additionalRequiredGates=['strength','strength'];set(bad);el('estimate').click();
  await wait(()=>el('status').textContent.includes('unavailable'));check(el('result').textContent==='');
  phase='CANCEL';set(createSyntheticThermalSubstrateExample());el('estimate').click();el('cancel').click();
  await new Promise(r=>setTimeout(r,30));check(el('result').textContent==='' && el('status').textContent.includes('cancelled'));
  phase='CHANGE';el('estimate').click();set(createSyntheticThermalSubstrateExample());
  await new Promise(r=>setTimeout(r,30));check(el('result').textContent==='' && el('status').textContent.includes('changed'));
  report={ok:true,checks,rows};
}catch{report={ok:false,phase};}
const nonce=new URL(location.href).searchParams.get('nonce');
await fetch('/__thermal_substrate_screen_result',{method:'POST',headers:{'content-type':'application/json','x-fixture-nonce':nonce},body:JSON.stringify(report)});
