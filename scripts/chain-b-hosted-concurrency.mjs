import { startBrowserCapturedChainB, capturedChainBBrowserSnapshot as snapshot } from '../dataviewer/solvers/adapters/chain-b-captured-browser-host.mjs';
import { inspectCapturedChainBProject } from '../packages/chains/src/chain-b-study.js';
import { getSolver, getCuratedExample } from '../dataviewer/solvers/registry.mjs';
import { validateSolverResult } from '../dataviewer/solvers/adapter-contract.mjs';

const check = (value, code) => { if (!value) throw Error(code); };
const digest = async text => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',
  new TextEncoder().encode(text))), b => b.toString(16).padStart(2,'0')).join('');
const nonce = new URL(location.href).searchParams.get('nonce');
async function report(value) {
  await fetch('/__chain_b_concurrency', { method:'POST',
    headers:{ 'content-type':'application/json', 'x-fixture-nonce':nonce }, body:JSON.stringify(value) });
}
try {
  const fixture = (await (await fetch('/tests/fixtures/rdkit-descriptors-reference.json')).json()).cases[0];
  check(fixture.id === 'rdkit-water-v2000', 'FIXTURE');
  const sdf = fixture.input.molBlock + '> <PUBCHEM_COMPOUND_CID>\n1\n\n$$$$\n';
  const capture = { cid:'1', sourceUrl:'https://pubchem.ncbi.nlm.nih.gov/compound/1',
    retrievalUrl:'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/1/SDF?record_type=3d',
    retrievedAt:'2026-12-20T00:00:00Z', rights:'Authored fixture only; not retrieved from PubChem.',
    representation:'PubChem SDF text returned by maintained client', dimension:3,
    identityCheck:'Embedded CID matches the requested CID.', sdf, sha256:await digest(sdf) };
  const request = { version:1, capture, options:{ forceFieldTable:'MMFF94', maxIterations:1000, conformerCount:2 } };
  // Two independent real OCL runs must both complete before testing cancellation.
  // Observe real browser Workers without replacing their implementation or messages.
  const BrowserWorker = globalThis.Worker, workerEvents = [];
  globalThis.Worker = class extends BrowserWorker {
    constructor(url, options) {
      super(url, options);
      check(new URL(url, location.href).pathname === '/assets/solvers/chain-b-captured-worker.mjs', 'WORKER_PATH');
      const worker = workerEvents.length;
      workerEvents.push({ worker, created:true, results:0 });
      this.addEventListener('message', ({ data }) => {
        if (data?.type === 'result') workerEvents[worker].results++;
      });
    }
  };
  const pairBefore = snapshot();
  const entry = getSolver('openchemlib-mmff94');
  const example = getCuratedExample('openchemlib-mmff94', 'ocl-two-captured-water');
  const exampleRequest = example?.input.parallelCaptures[0];
  check(entry && example && example.input.parallelCaptures.length === 2 &&
    exampleRequest.capture.sha256 === request.capture.sha256 && exampleRequest.capture.sdf === request.capture.sdf &&
    exampleRequest.options.forceFieldTable === request.options.forceFieldTable &&
    exampleRequest.options.maxIterations === request.options.maxIterations &&
    exampleRequest.options.conformerCount === request.options.conformerCount, 'REGISTRY_EXAMPLE');
  let hookCalls = 0;
  const accessor = { get parallelCaptures() { hookCalls++; return example.input.parallelCaptures; } };
  const hook = { parallelCaptures:[{ toJSON() { hookCalls++; return request; } }, request] };
  const oversized = { parallelCaptures:[{ text:'é'.repeat(33000) }, {}] };
  for (const input of [accessor, hook, oversized]) {
    const rejected = await Promise.resolve().then(() => entry.run(input, { signal:new AbortController().signal }))
      .then(() => false, () => true);
    check(rejected && hookCalls === 0, 'WIRE_REJECTION');
  }
  const pending = entry.run(example.input, { signal:new AbortController().signal });
  const deadline = Date.now() + 10000;
  while (snapshot().busy !== 2 && Date.now() < deadline) await new Promise(done => setTimeout(done, 1));
  const pairOccupied = snapshot();
  check(pairOccupied.busy === 2 && pairOccupied.allocated === 2, 'PAIR_OCCUPIED');
  const pairResult = validateSolverResult(await pending);
  globalThis.Worker = BrowserWorker;
  const p = pairResult.provenance;
  const pairBindings = [1,2].map(i => ({ inputs:p['job'+i+'Inputs'],
    definition:p['job'+i+'Definition'], artifact:p['job'+i+'Artifact'] }));
  const pairDone = snapshot();
  check(p.mode === 'independent browser worker jobs' && pairResult.metrics.length === 4 &&
    JSON.stringify(pairBindings[0]) === JSON.stringify(pairBindings[1]) &&
    workerEvents.length === 2 && workerEvents.every(event => event.created && event.results === 1) &&
    pairDone.busy === 0 && pairDone.quarantined === 0, 'PAIR_SUCCESS');
  const before = snapshot(), cancel = new AbortController(), survivor = new AbortController();
  const first = startBrowserCapturedChainB(request, cancel.signal);
  const cancelled = first.result.then(() => false, e => e.code === 'CANCELLED');
  const second = startBrowserCapturedChainB(request, survivor.signal);
  const secondResult = second.result;
  const occupied = snapshot();
  check(occupied.busy === 2 && occupied.allocated === 2, 'TWO_LEASES');
  function denied() {
    try { startBrowserCapturedChainB(request, new AbortController().signal); return false; }
    catch (e) { return e.code === 'RESOURCE_LIMIT'; }
  }
  check(denied(), 'CAPACITY_BEFORE_CANCEL');
  cancel.abort();
  const afterCancel = snapshot();
  check(afterCancel.busy === 2 && denied(), 'CANCEL_RETAINS_LEASE');
  check(await cancelled, 'CANCELLED_PUBLICATION');
  await first.settled;
  const survivorProject = await secondResult;
  await second.settled;
  const inspected = await inspectCapturedChainBProject(survivorProject);
  check(inspected.trust === 'integrity-checked-untrusted', 'SURVIVOR_INSPECTION');
  const tampered = JSON.parse(survivorProject);
  tampered.revisions.at(-1).document.authoredRecords[0].result.inputsSHA256 = '0'.repeat(64);
  const rejectedTamper = await inspectCapturedChainBProject(JSON.stringify(tampered)).then(() => false, () => true);
  check(rejectedTamper, 'TAMPER_REJECTION');
  const released = snapshot();
  check(released.busy === 0 && released.allocated === 2 && released.quarantined === 0, 'RELEASED');
  const reuse = startBrowserCapturedChainB(request, new AbortController().signal);
  const reusing = snapshot();
  check(reusing.busy === 1 && reusing.allocated === 2, 'REUSE_LEASE');
  const reuseProject = await reuse.result;
  await reuse.settled;
  const again = await inspectCapturedChainBProject(reuseProject);
  const artifact = x => x.evidence.result.outputs[0].artifact.sha256;
  check(artifact(inspected) === artifact(again), 'REUSE_BINDING');
  await report({ ok:true, request, mode:'independent-worker-jobs', wireRejections:3, hookCalls, rejectedTamper,
    pair:{ before:pairBefore, occupied:pairOccupied, done:pairDone, workers:workerEvents, bindings:pairBindings },
    snapshots:{ before, occupied, afterCancel, released, reusing, final:snapshot() },
    cancelledPublicationRejected:true, survivorProject, reuseProject });
} catch (e) {
  await report({ ok:false, code:String(e.message).replace(/[^A-Za-z0-9_]/g,'').slice(0,80) });
}
