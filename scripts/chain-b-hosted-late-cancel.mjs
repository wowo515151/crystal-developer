import { startBrowserCapturedChainB, capturedChainBBrowserSnapshot as snapshot } from '../dataviewer/solvers/adapters/chain-b-captured-browser-host.mjs';
import { inspectCapturedChainBProject } from '../packages/chains/src/chain-b-study.js';
import { getCuratedExample } from '../dataviewer/solvers/registry.mjs';
const check = (ok, code) => { if (!ok) throw Error(code); };
const nonce = new URL(location.href).searchParams.get('nonce');
async function report(value) {
  await fetch('/__late_cancel', { method:'POST', headers:{'content-type':'application/json','x-fixture-nonce':nonce}, body:JSON.stringify(value) });
}
try {
  const request = getCuratedExample('openchemlib-mmff94','ocl-two-captured-water').input.parallelCaptures[0];
  const abort = new AbortController(), NativeWorker = globalThis.Worker;
  let observed = null, occupied = null, afterAbort = null, messages = 0;
  globalThis.Worker = class extends NativeWorker {
    constructor(url, options) {
      super(url, options);
      check(new URL(url, location.href).pathname === '/assets/solvers/chain-b-captured-worker.mjs', 'WORKER_PATH');
      // Register before the host listener, observing the genuine returned computation.
      this.addEventListener('message', ({data}) => {
        if (data?.type === 'result' && !observed) {
          messages++; observed = data.project; occupied = snapshot();
          abort.abort(); afterAbort = snapshot();
        }
      });
    }
  };
  const before = snapshot();
  const task = startBrowserCapturedChainB(request, abort.signal);
  const rejected = task.result.then(() => false, e => e.code === 'CANCELLED');
  check(await rejected, 'PUBLICATION');
  await task.settled;
  check(messages === 1 && typeof observed === 'string' && occupied.busy === 1 &&
    afterAbort.busy === 1 && afterAbort.cancellations === before.cancellations + 1, 'LEASE_HELD');
  const inspected = await inspectCapturedChainBProject(observed);
  check(inspected.trust === 'integrity-checked-untrusted' &&
    inspected.evidence.result.outputs[0].artifact.value.attempts.some(a => a.status === 'success'), 'REAL_COMPUTATION');
  const released = snapshot();
  check(released.busy === 0 && released.quarantined === 0, 'RELEASE');
  globalThis.Worker = NativeWorker;
  const next = startBrowserCapturedChainB(request, new AbortController().signal);
  check(snapshot().busy === 1 && snapshot().allocated === released.allocated, 'REUSE');
  const result = await next.result; await next.settled;
  const survivor = await inspectCapturedChainBProject(result);
  check(survivor.evidence.result.outputs[0].artifact.sha256 === inspected.evidence.result.outputs[0].artifact.sha256 &&
    snapshot().busy === 0, 'REUSE_BINDING');
  await report({ok:true, computed:true, cancelled:true, held:true, reused:true});
} catch (error) { await report({ok:false, code:String(error.message).replace(/[^A-Z_0-9]/g,'').slice(0,64)}); }
