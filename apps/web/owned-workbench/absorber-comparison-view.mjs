import { createAbsorberComparison } from '../../../packages/sdk/src/absorber-comparison.mjs';
import { createAbsorberComparisonAgent } from '../../../packages/sdk/src/absorber-comparison-agent.mjs';
import { canonical } from '../../../packages/imports/src/json.ts';
import { sha256Text } from '../../../packages/chains/src/sha256.ts';

const clone=value=>JSON.parse(JSON.stringify(value));

/** A read-only comparison panel. Inventory and receipts are supplied only by the host. */
export function mountAbsorberComparison(container,{hostEvidence=null}={}){
  const document=container.ownerDocument,root=document.createElement('section');
  root.dataset.independentChainView='';
  root.innerHTML=`<fieldset><legend>Matched absorber screening comparison</legend>
    <p>Compares retained fixed-model screening records. Film-area costs and finite-band power remain separate conditional evidence. This panel does not rank candidates or qualify a device or module. The built-in example is synthetic and illustrative only; its schema permission flags make no rights or scientific-validity claim.</p>
    <label>Incumbent <select data-incumbent></select></label>
    <label>Challenger <select data-challenger></select></label>
    <button type="button" data-inspect disabled>Inspect matched evidence</button>
    <button type="button" data-export disabled>Export current result</button></fieldset>
    <p data-status role="status" aria-live="polite">No host-pinned inventory or application receipts are available.</p>
    <section data-conditions aria-label="Compared conditions"></section>
    <section data-cost-reasons aria-label="Independent cost evidence reasons"></section>
    <pre data-result aria-label="Current comparison result"></pre>
    <textarea data-exported aria-label="Exported current comparison" rows="10" cols="70" readonly hidden></textarea>`;
  container.replaceChildren(root);
  const el=name=>root.querySelector('[data-'+name+']');
  const listeners=new AbortController();
  let evidence=null,reader=null,agent=null,generation=0,disposed=false,current=null;
  const clear=()=>{current=null;el('result').textContent='';el('conditions').replaceChildren();el('cost-reasons').replaceChildren();
    el('exported').value='';el('exported').hidden=true;el('export').disabled=true;};
  const invalidate=message=>{generation++;clear();el('status').textContent=message;};
  const option=(value,label)=>{const item=document.createElement('option');item.value=value;item.textContent=label;return item;};
  function refreshChoices(){
    const fixed=(evidence?.inventory?.records??[]).filter(row=>row?.route==='fixed-model'&&row?.binding?.candidateId&&
      row?.result?.outputs?.performance?.conditions&&typeof row.result.outputs.performance.conditions==='object');
    for(const key of ['incumbent','challenger']){
      const select=el(key),previous=select.value;select.replaceChildren(...fixed.map(row=>option(row.recordId,row.binding.candidateId+' · '+row.binding.phaseId)));
      if(fixed.some(row=>row.recordId===previous))select.value=previous;
      else if(fixed.length)select.value=fixed[key==='challenger'&&fixed.length>1?1:0].recordId;
    }
    el('inspect').disabled=!reader||fixed.length<2;
  }
  function updateHostEvidence(next){
    if(disposed)return;
    invalidate(next?'Host evidence changed. Inspect again.':'Host-pinned evidence unavailable.');
    evidence=next?{inventory:clone(next.inventory),receipts:clone(next.receipts??[]),pin:next.pin??null}:null;
    reader=null;agent=null;refreshChoices();
    if(!evidence){el('status').textContent='No host-pinned inventory or application receipts are available.';return;}
    const token=generation;
    void (async()=>{
      try{
        if(!evidence.pin||typeof evidence.pin.kind!=='string'||!Number.isInteger(evidence.pin.version)||
          evidence.pin.receiptCount!==evidence.receipts.length||
          await sha256Text(canonical(evidence.inventory))!==evidence.pin.inventorySHA256||
          await sha256Text(canonical(evidence.receipts))!==evidence.pin.receiptsSHA256)throw Error('pin');
        const [api,headless]=await Promise.all([createAbsorberComparison(evidence.inventory,evidence.receipts),
          createAbsorberComparisonAgent(evidence.inventory,evidence.receipts)]);
        if(disposed||token!==generation)return;
        reader=api;agent=headless;refreshChoices();
        el('status').textContent=evidence.illustrativeOnly
          ? 'Synthetic illustrative records ready. No application receipt is supplied; no rights, scientific or product qualification is made.'
          : 'Host-pinned evidence ready. Scientific admission is not established by this comparison.';
      }catch{
        if(!disposed&&token===generation){reader=null;agent=null;refreshChoices();
          el('status').textContent='Host evidence failed validation; comparison withheld.';}
      }
    })();
  }
  function selection(recordId){
    const record=evidence.inventory.records.find(item=>item.recordId===recordId);
    return record?{binding:clone(record.binding),route:record.route,thicknessesM:[record.thicknessM]}:null;
  }
  function appendRow(parent,label,value){const p=document.createElement('p');p.textContent=label+': '+String(value??'missing');parent.append(p);}
  function showBinding(parent,label,binding,thickness){
    appendRow(parent,label+' candidate',binding?.candidateId);appendRow(parent,label+' phase',binding?.phaseId);
    appendRow(parent,label+' input SHA-256',binding?.inputSHA256);appendRow(parent,label+' temperature (K)',binding?.temperatureK);
    appendRow(parent,label+' thickness (m)',thickness);appendRow(parent,label+' spectrum SHA-256',binding?.spectrumSHA256);
    appendRow(parent,label+' orientation',binding?.orientation);appendRow(parent,label+' method SHA-256',binding?.methodSHA256);
  }
  el('incumbent').addEventListener('change',()=>invalidate('Selection changed. Prior result cleared.'),{signal:listeners.signal});
  el('challenger').addEventListener('change',()=>invalidate('Selection changed. Prior result cleared.'),{signal:listeners.signal});
  el('inspect').addEventListener('click',async()=>{
    if(!reader||!agent||!evidence)return;
    const left=selection(el('incumbent').value),right=selection(el('challenger').value);
    if(!left||!right){invalidate('Select two retained records.');return;}
    const token=++generation;clear();el('status').textContent='Inspecting host-pinned evidence…';
    try{
      const request={incumbent:left,selections:[right]},result=reader.compare(request);
      const wire=JSON.stringify({protocolVersion:1,method:'catalogue.absorber-comparison',requestId:'workbench-review',arguments:[request]});
      const agentReply=JSON.parse(agent.dispatch(wire));
      if(!agentReply.ok||JSON.stringify(agentReply.value)!==JSON.stringify(result))throw Error('parity');
      if(disposed||token!==generation)return;
      current={request,result,pin:evidence.pin};
      el('result').textContent=JSON.stringify(result,null,2);
      appendRow(el('conditions'),'Host evidence inventory SHA-256',evidence.pin?.inventorySHA256??'not supplied');
      appendRow(el('conditions'),'Host application-receipts SHA-256',evidence.pin?.receiptsSHA256??'not supplied');
      showBinding(el('conditions'),'Incumbent',result.incumbent?.binding,result.incumbent?.thicknessM);
      for(const row of result.rows??[])for(const point of row.points??[]){
        appendRow(el('conditions'),'Challenger '+row.index+' status',point.status);
        appendRow(el('conditions'),'Challenger reason',point.reason??'matched screening receipt');
        showBinding(el('conditions'),'Challenger '+row.index,point.candidate?.binding,point.candidate?.thicknessM);
      }
      appendRow(el('cost-reasons'),'Film area basis',result.areaReason??(result.acceptedFilmAreaCost?'retained matched inspected lot':'missing'));
      appendRow(el('cost-reasons'),'Per-watt denominator',result.modeledWattReason??(result.modeledWattCost?'pinned finite-band power present':'missing'));
      for(const row of result.modeledWattWithheld??[])appendRow(el('cost-reasons'),row.role+' denominator withheld for '+row.candidateId,row.reason);
      el('status').textContent='Comparison inspected. Conditions and area / power evidence are reported independently.';
      el('export').disabled=false;
    }catch{if(!disposed&&token===generation)el('status').textContent='Comparison unavailable; prior result cleared.';}
  },{signal:listeners.signal});
  el('export').addEventListener('click',()=>{
    if(!current)return;
    el('exported').value=JSON.stringify(current,null,2);el('exported').hidden=false;
  },{signal:listeners.signal});
  updateHostEvidence(hostEvidence);
  return Object.freeze({updateHostEvidence,dispose(){if(disposed)return;disposed=true;generation++;listeners.abort();clear();root.remove();}});
}
