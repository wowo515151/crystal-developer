import { screenDeclaredThermalSubstrate, reassessDeclaredThermalSubstrateConditions }
  from '../../../packages/chains/src/declared-thermal-substrate-service.ts';
import { createSyntheticThermalSubstrateExample } from './thermal-substrate-example.mjs';
export function mountThermalSubstrateScreen(container) {
  const root=container.ownerDocument.createElement('div'); root.dataset.independentChainView='';
  root.innerHTML=`<fieldset><legend>Declared thermal substrate screen</legend>
    <p>Enter a complete version 1 request with specimen, conditions, property evidence, limits and optional geometry. Evidence remains caller-declared.</p>
    <label>Request JSON <textarea data-request rows="12" cols="70" spellcheck="false"></textarea></label>
    <button type="button" data-example>Load synthetic example</button><button type="button" data-estimate>Screen declared inputs</button>
    <label>Condition changes for the retained selection <textarea data-changes rows="3" cols="70" spellcheck="false" placeholder='{"direction":"x"}'></textarea></label>
    <button type="button" data-reassess>Recheck retained selection</button>
    <button type="button" data-cancel disabled>Cancel</button></fieldset>
    <p data-status role="status" aria-live="polite">No request evaluated.</p><pre data-result></pre>`;
  container.replaceChildren(root);
  const el=k=>root.querySelector('[data-'+k+']'),listeners=new AbortController();
  let generation=0,pending,disposed=false,retainedResult=null;
  function stop(message) { ++generation; pending?.abort(); pending=undefined; el('cancel').disabled=true; el('status').textContent=message; }
  el('request').addEventListener('input',()=>{stop('Inputs changed. Screen again.');retainedResult=null;el('result').textContent='';},{signal:listeners.signal});
  el('changes').addEventListener('input',()=>{stop('Condition changes edited. Recheck the retained selection.');},{signal:listeners.signal});
  el('example').addEventListener('click',()=>{stop('Synthetic example loaded.');retainedResult=null;el('result').textContent='';
    el('request').value=JSON.stringify(createSyntheticThermalSubstrateExample(),null,2);},{signal:listeners.signal});
  el('cancel').addEventListener('click',()=>stop('Screen cancelled.'),{signal:listeners.signal});
  el('estimate').addEventListener('click',async()=>{
    stop('Screening declared inputs.');el('result').textContent='';
    retainedResult=null;
    const token=generation,controller=new AbortController();pending=controller;el('cancel').disabled=false;
    try {
      const text=el('request').value;
      if (new TextEncoder().encode(text).length>131072) throw Error();
      const value=await screenDeclaredThermalSubstrate(JSON.parse(text),controller.signal);
      if (!disposed && token===generation) {retainedResult=value;el('result').textContent=JSON.stringify(value,null,2);
        el('status').textContent='Declared thermal screen: '+value.status+'. Conditional inputs only.';}
    } catch { if (!disposed && token===generation) el('status').textContent='Thermal screen unavailable for this request.'; }
    finally {if (!disposed && token===generation) {pending=undefined;el('cancel').disabled=true;}}
  },{signal:listeners.signal});
  el('reassess').addEventListener('click',async()=>{
    stop('Rechecking the retained declared selection.');el('result').textContent='';
    const token=generation,controller=new AbortController();pending=controller;el('cancel').disabled=false;
    try {
      if (!retainedResult) throw Object.assign(Error(),{code:'STALE_SELECTION'});
      const text=el('changes').value;
      if (new TextEncoder().encode(text).length>8192) throw Error();
      const value=await reassessDeclaredThermalSubstrateConditions(retainedResult,JSON.parse(text),controller.signal);
      if (!disposed && token===generation) {el('result').textContent=JSON.stringify(value,null,2);
        el('status').textContent='Condition review: '+value.status+'. Mismatches remain unsupported.';}
    } catch {if (!disposed && token===generation) el('status').textContent='Condition review unavailable. Re-screen the same declared selection.';}
    finally {if (!disposed && token===generation) {pending=undefined;el('cancel').disabled=true;}}
  },{signal:listeners.signal});
  return {dispose(){if(disposed)return;disposed=true;stop('Disposed.');listeners.abort();root.remove();}};
}
