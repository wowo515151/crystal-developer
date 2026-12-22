import {screenLithiumNiobateAxial} from '../../../packages/chains/src/lithium-niobate-screen.ts';
import {lithiumNiobateBytes} from '../../../packages/applications/src/lithium-niobate.ts';
import {createLithiumScreenExample} from './lithium-niobate-screen-example.mjs';
export function mountLithiumNiobateScreen(container){
  const root=container.ownerDocument.createElement('div');root.dataset.independentChainView='';
  root.innerHTML=`<fieldset><legend>LiNbO₃ axial dielectric/piezoelectric screen</legend>
    <p>Declare temperature, strain, field, boundary, frequency and source-fit windows. A specified frequency or unsupported gate remains unknown.</p>
    <label>Request JSON <textarea data-request rows="12" cols="70" spellcheck="false"></textarea></label>
    <button type="button" data-example>Load illustrative limits</button><button type="button" data-estimate>Screen source fit</button>
    <button type="button" data-cancel disabled>Cancel</button></fieldset>
    <p data-status role="status" aria-live="polite">No request evaluated.</p><pre data-result></pre>`;
  container.replaceChildren(root);
  const el=k=>root.querySelector('[data-'+k+']'),listeners=new AbortController();
  let generation=0,pending,disposed=false;
  function stop(message){++generation;pending?.abort();pending=undefined;el('cancel').disabled=true;el('status').textContent=message;}
  el('request').addEventListener('input',()=>{stop('Inputs changed. Screen again.');el('result').textContent='';},{signal:listeners.signal});
  el('example').addEventListener('click',()=>{stop('Illustrative limits loaded.');el('result').textContent='';
    el('request').value=JSON.stringify(createLithiumScreenExample(),null,2);},{signal:listeners.signal});
  el('cancel').addEventListener('click',()=>stop('Screen cancelled.'),{signal:listeners.signal});
  el('estimate').addEventListener('click',async()=>{
    stop('Reading pinned coefficients.');el('result').textContent='';
    const token=generation,controller=new AbortController();pending=controller;el('cancel').disabled=false;
    try{
      const text=el('request').value;if(new TextEncoder().encode(text).length>4096)throw Error();
      const request=JSON.parse(text),url=new URL('../../../packages/applications/data/lithium-niobate-bouchy-2022.json',import.meta.url);
      if(url.origin!==location.origin)throw Error();
      const response=await fetch(url,{credentials:'omit',redirect:'error',signal:controller.signal});
      if(!response.ok||response.url!==url.href||!response.body)throw Error();
      const reader=response.body.getReader(),bytes=new Uint8Array(lithiumNiobateBytes);let size=0;
      try{for(;;){const part=await reader.read();if(part.done)break;if(size+part.value.length>bytes.length){await reader.cancel();throw Error();}
        bytes.set(part.value,size);size+=part.value.length;}}finally{reader.releaseLock();}
      if(size!==bytes.length)throw Error();
      const result=await screenLithiumNiobateAxial(new TextDecoder('utf-8',{fatal:true}).decode(bytes),request,controller.signal);
      if(!disposed&&token===generation){el('result').textContent=JSON.stringify(result,null,2);
        el('status').textContent='LiNbO3 source-fit screen: '+result.status+'. Conditional axial scope only.';}
    }catch{if(!disposed&&token===generation)el('status').textContent='LiNbO3 screen unavailable for this input or source.';}
    finally{if(!disposed&&token===generation){pending=undefined;el('cancel').disabled=true;}}
  },{signal:listeners.signal});
  return {dispose(){if(disposed)return;disposed=true;stop('Disposed.');listeners.abort();root.remove();}};
}
