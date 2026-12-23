// Genuine maintained-client capture. No source body leaves the temporary browser.
const check = (v, code) => { if (!v) throw Error(code); };
const wait = async (predicate, code) => {
  const until = performance.now() + 45000;
  while (!predicate()) {
    check(performance.now() < until, code);
    await new Promise(resolve => setTimeout(resolve, 25));
  }
};
const el = id => document.getElementById(id);
const part = (panel, name) => el(panel + '-panel').querySelector('[data-part="' + name + '"]');
const a = name => part('chain-a', name), b = name => part('chain-b', name);
const cids = ['180','887','2519'], cid = cids[0];
// The view exposes only the existing fixed preflight stage/reason vocabulary.
const preflightStages = ['request','capture','projection','descriptor','graph'];
const preflightReasons = ['CANCELLED','RESOURCE_LIMIT','INVALID_WIRE_DATA','REQUIRES_3D','REQUIRES_EMBEDDED_CID',
  'V2000_3D_REQUIRED','INVALID_ATOM_COUNT','ATOM_COUNT_OUTSIDE_SCOPE','CID_MISMATCH','MALFORMED_ATOM_ROW',
  'COORDINATE_OUTSIDE_SCOPE','PROJECTION_REJECTED','DUPLICATE_COORDINATES','VALIDATION_REJECTED',
  'UNSUPPORTED_DESCRIPTOR_FEATURE','DESCRIPTOR_FORMAT_REJECTED','IMPLEMENTATION_FAILURE'];
const preflightCodes = preflightStages.flatMap(stage => preflightReasons.map(reason =>
  'PREPARE_' + stage.toUpperCase() + '_' + reason));
const allowed = new Set(cids.flatMap(id => ['3d','2d'].map(d =>
  'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/' + id + '/SDF?record_type=' + d)));
const realFetch = globalThis.fetch.bind(globalThis), seen = new Set();
globalThis.fetch = (url, init = {}) => {
  const address = typeof url === 'string' ? url : url.url, parsed = new URL(address, location.href);
  if (parsed.origin === location.origin) return realFetch(url, init);
  check(allowed.has(address) && !seen.has(address) && seen.size < 6, 'PROVIDER_SCOPE');
  seen.add(address); return realFetch(url, { ...init, redirect:'error', credentials:'omit' });
};
let report;
try {
  await import('/apps/web/owned-workbench/entry.mjs');
  el('title').value = 'Hosted genuine Chain B handoff'; el('create').click();
  await wait(() => el('project-state').textContent.includes('revision 1'), 'CREATE');
  const projectId = el('project-id').value;
  el('chain-a-cids').value = cids.join(','); el('chain-a-acquire').click();
  await wait(() => el('chain-a-acquire-status').textContent.startsWith('Retained '), 'ACQUIRE');
  check(seen.size >= cids.length && !a('run').disabled, 'ACQUISITION_HANDOFF');
  a('run').click(); await wait(() => a('status').textContent.startsWith('Completed '), 'CHAIN_A');
  a('export').click(); await wait(() => a('package').value.length > 0, 'SOURCE_EXPORT');
  const pkg = JSON.parse(a('package').value), capture = pkg.entries.find(item => item.id === 'source').data;
  check(capture.cids.join(',') === cids.join(',') && !('unavailable' in capture.records[0]), 'SOURCE_ORDER');
  await wait(() => b('runtime').textContent.startsWith('Fixed OpenChemLib'), 'RUNTIME');
  b('cid').value = cid; b('cid').dispatchEvent(new Event('change')); b('use').click();
  // Capture the actual separate UI controls before preparing the source.
  const enteredOptions = { forceFieldTable:b('table').value, maxIterations:b('iterations').valueAsNumber,
    conformerCount:b('count').valueAsNumber };
  b('prepare').click(); await wait(() => {
    const status = b('status').textContent;
    for (const stage of preflightStages) for (const reason of preflightReasons)
      if (status === 'Source ' + stage + ': ' + reason) throw Error('PREPARE_' + stage.toUpperCase() + '_' + reason);
    return !b('run').disabled;
  }, 'PREPARE');
  const sourceCapture = JSON.parse(b('capture').value), receipt = JSON.parse(b('preflight').textContent);
  check(sourceCapture.cid === cid && sourceCapture.sha256 === capture.records[0].sha256 && receipt.captureSHA256 === sourceCapture.sha256, 'SOURCE_BINDING');
  const {startBrowserCapturedChainB: start, capturedChainBBrowserSnapshot: pool} =
    await import('/dataviewer/solvers/adapters/chain-b-captured-browser-host.mjs');
  const {inspectCapturedChainBProject: inspect} = await import('/packages/chains/src/chain-b-study.js');
  const request = {version:1, capture:sourceCapture, options:enteredOptions}, NativeWorker = globalThis.Worker;
  const workers = []; let cancelObservation = null;
  globalThis.Worker = class extends NativeWorker {
    constructor(url, options) {
      super(url, options);
      check(new URL(url, location.href).pathname === '/assets/solvers/chain-b-captured-worker.mjs', 'WORKER_PATH');
      const record = {terminated:false, results:0}; workers.push(record);
      this.addEventListener('message', ({data}) => {
        if (data?.type !== 'result') return;
        record.results++;
        if (record === workers[0] && !cancelObservation) {
          const before = pool(); b('cancel').click(); cancelObservation = {before, after:pool()};
        }
      });
      this.onRetire = () => { record.terminated = true; };
    }
    terminate() { super.terminate(); this.onRetire(); }
  };
  b('run').click();
  const survivor = start(request, new AbortController().signal);
  check(pool().busy === 2 && workers.length === 2, 'TWO_WORKERS');
  const survivorProject = await survivor.result; await survivor.settled;
  const survivorEvidence = await inspect(survivorProject);
  check(survivorEvidence.trust === 'integrity-checked-untrusted' &&
    survivorEvidence.evidence.result.outputs[0].artifact.value.attempts.some(a => a.status === 'success'), 'SURVIVOR');
  await wait(() => pool().busy === 0 && !!cancelObservation, 'CANCEL_SETTLEMENT');
  check(cancelObservation.before.busy === cancelObservation.after.busy &&
    cancelObservation.after.cancellations === cancelObservation.before.cancellations + 1 &&
    b('status').textContent.startsWith('Publication cancelled') && b('save-evidence').disabled, 'CANCEL_LEASE');
  b('prepare').click(); await wait(() => !b('run').disabled, 'REPREPARE');
  b('run').click(); await wait(() => b('status').textContent === 'Ensemble retained. Inspect attempt outcomes.', 'REUSE');
  const result = JSON.parse(b('result').textContent);
  check(workers.length === 2 && result.trust === 'native-produced' && result.captureSHA256 === sourceCapture.sha256 &&
    result.scientificQualification === false, 'REUSE_BINDING');
  await wait(() => pool().allocated === 0, 'IDLE_RETIREMENT');
  check(workers.every(w => w.terminated) && pool().busy === 0 && pool().quarantined === 0, 'RETIRED');
  b('run').click(); await wait(() => b('status').textContent === 'Ensemble retained. Inspect attempt outcomes.', 'FRESH_RUN');
  const fresh = JSON.parse(b('result').textContent);
  check(workers.length === 3 && fresh.captureSHA256 === sourceCapture.sha256 &&
    fresh.ensembleSHA256 === result.ensembleSHA256 && !workers[2].terminated, 'FRESH_BINDING');
  report = {ok:true, phase:'COMPLETE', attempts:fresh.attempts.length,
    successful:fresh.attempts.filter(row => row.status === 'success').length};
} catch (error) {
  const codes = [...preflightCodes, 'CREATE','ACQUIRE','ACQUISITION_HANDOFF','CHAIN_A','SOURCE_EXPORT','SOURCE_ORDER','RUNTIME',
    'PREPARE','SOURCE_BINDING','WORKER_PATH','TWO_WORKERS','SURVIVOR','CANCEL_SETTLEMENT','CANCEL_LEASE',
    'REPREPARE','REUSE','REUSE_BINDING','IDLE_RETIREMENT','RETIRED','FRESH_RUN','FRESH_BINDING','PROVIDER_SCOPE'];
  report = {ok:false, phase:codes.includes(error?.message) ? error.message : 'UNCLASSIFIED'};
} finally { globalThis.fetch = realFetch; }
await realFetch('/__genuine_chain_b_idle_retirement', {method:'POST', headers:{
  'Content-Type':'application/json','X-Fixture-Nonce':new URL(location.href).searchParams.get('nonce')
}, body:JSON.stringify(report)});
