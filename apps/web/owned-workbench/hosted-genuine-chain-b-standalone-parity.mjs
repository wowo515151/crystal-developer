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
let report, stage = 'START';
try {
  stage = 'CREATE';
  await import('/apps/web/owned-workbench/entry.mjs');
  el('title').value = 'Hosted genuine Chain B handoff'; el('create').click();
  await wait(() => el('project-state').textContent.includes('revision 1'), 'CREATE');
  const projectId = el('project-id').value;
  stage = 'ACQUIRE';
  el('chain-a-cids').value = cids.join(','); el('chain-a-acquire').click();
  await wait(() => el('chain-a-acquire-status').textContent.startsWith('Retained '), 'ACQUIRE');
  check(seen.size >= cids.length && !a('run').disabled, 'ACQUISITION_HANDOFF');
  stage = 'CHAIN_A';
  a('run').click(); await wait(() => a('status').textContent.startsWith('Completed '), 'CHAIN_A');
  a('export').click(); await wait(() => a('package').value.length > 0, 'SOURCE_EXPORT');
  stage = 'SOURCE';
  const pkg = JSON.parse(a('package').value), capture = pkg.entries.find(item => item.id === 'source').data;
  check(capture.cids.join(',') === cids.join(',') && !('unavailable' in capture.records[0]), 'SOURCE_ORDER');
  stage = 'PREPARE';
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
  stage = 'BIND';
  const request = JSON.parse(b('capture').value), receipt = JSON.parse(b('preflight').textContent);
  check(request.cid === cid && request.sha256 === capture.records[0].sha256 && receipt.captureSHA256 === request.sha256, 'SOURCE_BINDING');

  stage = 'STANDALONE';
  const frame = document.createElement('iframe'); frame.src = '/apps/web/chain-b/index.html'; document.body.append(frame);
  try {
    await wait(() => frame.contentDocument?.querySelector('[data-part="runtime"]')?.textContent.startsWith('Fixed OpenChemLib'), 'STANDALONE');
    const doc = frame.contentDocument, win = frame.contentWindow;
    const sb = name => doc.querySelector('[data-part="' + name + '"]');
    // Test-only same-origin transfer of the genuine retained capture. No provider response is fabricated.
    sb('capture').value = b('capture').value;
    sb('capture').dispatchEvent(new win.Event('input', {bubbles:true}));
    sb('table').value = enteredOptions.forceFieldTable;
    sb('iterations').value = String(enteredOptions.maxIterations);
    sb('count').value = String(enteredOptions.conformerCount);
    sb('prepare').click(); await wait(() => !sb('run').disabled, 'STANDALONE');
    const standaloneReceipt = JSON.parse(sb('preflight').textContent);
    check(standaloneReceipt.captureSHA256 === receipt.captureSHA256 &&
      standaloneReceipt.molBlockSHA256 === receipt.molBlockSHA256 &&
      standaloneReceipt.graphSHA256 === receipt.graphSHA256 &&
      sb('capture').value === b('capture').value, 'SOURCE_PARITY');
    stage = 'WORKBENCH_RUN';
    b('run').click(); await wait(() => b('status').textContent === 'Ensemble retained. Inspect attempt outcomes.', 'WORKBENCH_RUN');
    const first = JSON.parse(b('result').textContent);
    stage = 'STANDALONE_RUN';
    sb('run').click(); await wait(() => sb('status').textContent === 'Ensemble retained. Inspect attempt outcomes.', 'STANDALONE_RUN');
    const second = JSON.parse(sb('result').textContent);
    check(first.trust === 'native-produced' && second.trust === 'native-produced' &&
      first.scientificQualification === false && second.scientificQualification === false &&
      first.captureSHA256 === second.captureSHA256 && first.graphSHA256 === second.graphSHA256 &&
      first.ensembleSHA256 === second.ensembleSHA256 && first.selectedSeed !== null &&
      first.selectedSeed === second.selectedSeed && first.attempts.length === 2 &&
      first.attempts.some(a => a.status === 'success'), 'ARTIFACT_PARITY');
    b('export-candidate').click(); sb('export-candidate').click();
    await wait(() => b('selection').value.length > 0 && sb('selection').value.length > 0, 'ARTIFACT_PARITY');
    const x = JSON.parse(b('selection').value), y = JSON.parse(sb('selection').value);
    check(x.captureSHA256 === y.captureSHA256 && x.graphSHA256 === y.graphSHA256 &&
      x.ensembleSHA256 === y.ensembleSHA256 && x.candidate.candidateSHA256 === y.candidate.candidateSHA256, 'ARTIFACT_PARITY');
    report = {ok:true, phase:'COMPLETE', atoms:receipt.atomCount, successful:first.attempts.filter(a => a.status === 'success').length};
  } finally { frame.remove(); }
} catch (error) {
  const codes = [...preflightCodes,'CREATE','ACQUIRE','ACQUISITION_HANDOFF','CHAIN_A','SOURCE_EXPORT','SOURCE_ORDER','RUNTIME',
    'PREPARE','SOURCE_BINDING','STANDALONE','SOURCE_PARITY','GRAPH_PARITY','WORKBENCH_RUN','STANDALONE_RUN','ARTIFACT_PARITY','PROVIDER_SCOPE'];
  report = {ok:false, phase:codes.includes(error?.message) ? error.message : 'UNCLASSIFIED'};
} finally { globalThis.fetch = realFetch; }
await realFetch('/__genuine_chain_b_standalone_parity', {method:'POST', headers:{
  'Content-Type':'application/json','X-Fixture-Nonce':new URL(location.href).searchParams.get('nonce')
}, body:JSON.stringify(report)});
