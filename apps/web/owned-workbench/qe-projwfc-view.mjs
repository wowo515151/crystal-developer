import { inspectQuantumEspressoProjwfc } from '../../../packages/sdk/src/quantum-espresso-projwfc.mjs';

export function mountQeProjwfc(root) {
  const q=name=>root.querySelector('[data-qe="'+name+'"]'); let token=0, active=null;
  async function inspect(){
    active?.abort(); active=new AbortController(); const controller=active, run=++token; q('result').textContent='';
    try {
      const output=q('output').files[0], selection=q('selection').files[0];
      if(!output||!selection||output.size>8*1024*1024||selection.size>256*1024) throw Error();
      const [sourceBuffer,requestText]=await Promise.all([output.arrayBuffer(),selection.text()]);
      const sourceText=new TextDecoder('utf-8',{fatal:true,ignoreBOM:true}).decode(sourceBuffer);
      const request=JSON.parse(requestText); const result=await inspectQuantumEspressoProjwfc({...request,sourceText},controller.signal);
      if(run!==token||q('output').files[0]!==output||q('selection').files[0]!==selection) return;
      q('result').textContent=JSON.stringify(result,null,2);
      q('status').textContent='Supplied scalar QE text inspected. Source identity, rights and physical qualification remain unverified.';
    } catch(error) { if(run===token) q('status').textContent=error?.code==='CANCELLED'?'Review cancelled.':'Review withheld. Check both local files, source mapping, and the exact original k/band/state selection.'; }
  }
  q('inspect').addEventListener('click',inspect);
  for(const name of ['output','selection']) q(name).addEventListener('change',()=>{token++;active?.abort();q('result').textContent='';q('status').textContent='Selection changed; prior result cleared.';});
  q('clear').addEventListener('click',()=>{token++;active?.abort();q('output').value='';q('selection').value='';q('result').textContent='';q('status').textContent='Cleared.';});
  return { dispose(){ token++; active?.abort(); } };
}
