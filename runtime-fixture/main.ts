import { RuntimeClient } from '../packages/runner/src/runtime-client.ts';
import type { RuntimeRequest } from '../packages/runner/src/types.ts';
const client=new RuntimeClient();
const probe={
  ready:true,
  error:undefined as string|undefined,
  execute:(request:RuntimeRequest)=>client.execute(request),
  cancel:(runId?:string)=>client.cancel(runId)
};
(globalThis as any).runtimeProbe=probe;
document.querySelector('#status')!.textContent='Ready: each study uses a fresh Worker.';
window.addEventListener('pagehide',()=>client.cancel(),{once:true});
