import { screenDeclaredThermalSubstrate } from '../../../packages/chains/src/declared-thermal-substrate-service.ts';
import { createSyntheticThermalSubstrateExample } from './thermal-substrate-example.mjs';
export function mountThermalSubstrateScreen(container) {
  const root=container.ownerDocument.createElement('div'); root.dataset.independentChainView='';
  root.innerHTML=`<fieldset><legend>Declared thermal substrate screen</legend>
    <p>Enter a complete version 1 request with specimen, conditions, property evidence, limits and optional geometry. Evidence remains caller-declared.</p>
    <label>Request JSON <textarea data-request rows="12" cols="70" spellcheck="false"></textarea></label>
    <button type="button" data-example>Load synthetic example</button><button type="button" data-estimate>Screen declared inputs</button>
    <button type="button" data-cancel disabled>Cancel</button></fieldset>
    <p data-status role="status" aria-live="polite">No request evaluated.</p><pre data-result></pre>`;
  container.replaceChildren(root);
  const el=k=>root.querySelector('[data-'+k+']'),listeners=new AbortController();
  let generation=0,pending,disposed=false;
  function stop(message) { ++generation; pending?.abort(); pending=undefined; el('cancel').disabled=true; el('status').textContent=message; }
  el('request').addEventListener('input',()=>{stop('Inputs changed. Screen again.');el('result').textContent='';},{signal:listeners.signal});
  el('example').addEventListener('click',()=>{stop('Synthetic example loaded.');el('result').textContent='';
    el('request').value=JSON.stringify(createSyntheticThermalSubstrateExample(),null,2);},{signal:listeners.signal});
  el('cancel').addEventListener('click',()=>stop('Screen cancelled.'),{signal:listeners.signal});
  el('estimate').addEventListener('click',async()=>{
    stop('Screening declared inputs.');el('result').textContent='';
    const token=generation,controller=new AbortController();pending=controller;el('cancel').disabled=false;
    try {
      const text=el('request').value;
      if (new TextEncoder().encode(text).length>131072) throw Error();
      const value=await screenDeclaredThermalSubstrate(JSON.parse(text),controller.signal);
      if (!disposed && token===generation) {el('result').textContent=JSON.stringify(value,null,2);
        el('status').textContent='Declared thermal screen: '+value.status+'. Conditional inputs only.';}
    } catch { if (!disposed && token===generation) el('status').textContent='Thermal screen unavailable for this request.'; }
    finally {if (!disposed && token===generation) {pending=undefined;el('cancel').disabled=true;}}
  },{signal:listeners.signal});
  return {dispose(){if(disposed)return;disposed=true;stop('Disposed.');listeners.abort();root.remove();}};
}
