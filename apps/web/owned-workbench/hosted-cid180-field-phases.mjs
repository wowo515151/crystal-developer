// The genuine capture is transferred only to the temporary runner's loopback Node host.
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
  stage = 'SOURCE_BINDING';
  const request = JSON.parse(b('capture').value), receipt = JSON.parse(b('preflight').textContent);
  check(request.cid === cid && request.sha256 === capture.records[0].sha256 && receipt.captureSHA256 === request.sha256
    && request.sha256 === '2c66595976c870176a485010290e5bf0409e74fbce2ea2b4410cf890f19ae42e'
    && enteredOptions.forceFieldTable === 'MMFF94' && enteredOptions.maxIterations === 1000
    && enteredOptions.conformerCount === 2, 'SOURCE_BINDING');


  stage = 'WORKBENCH_RUN';
  b('run').click(); await wait(() => b('status').textContent === 'Ensemble retained. Inspect attempt outcomes.', 'WORKBENCH_RUN');
  const result = JSON.parse(b('result').textContent);
  check(result.trust === 'native-produced' && result.scientificQualification === false &&
    result.graphSHA256 === 'e73555c9b358af67eebf15fb269bbb0541fc1e2c951a818a6290d28b610f4a83' &&
    result.selectedSeed !== null && result.attempts.length === 2 &&
    result.attempts.some(a => a.status === 'success'), 'ARTIFACT_PARITY');
  b('export-candidate').click();
  await wait(() => b('selection').value.length > 0, 'ARTIFACT_PARITY');
  const selection = JSON.parse(b('selection').value);
  stage = 'SAVE';
  b('save-evidence').click(); await wait(() => b('status').textContent.startsWith('Evidence retained in '), 'SAVE');
  stage = 'EXPORT';
  b('export-project').click(); await wait(() => b('project').value.length > 0, 'EXPORT');
  const project = b('project').value;
  stage = 'BRIDGE_TRANSPORT';
  const bridgeFetch = realFetch;
  const response = await bridgeFetch('/__genuine_chain_b_sdk_bridge', { method:'POST', headers:{
    'Content-Type':'application/json','X-Fixture-Nonce':new URL(location.href).searchParams.get('nonce')
  }, body:JSON.stringify({version:1,capture:request,options:enteredOptions,project}) });
  stage = 'BRIDGE_RESPONSE';
  const bridge = await response.json();
  if (!response.ok) throw Error(['INPUT','INSPECT','BINDING','RUN','SUMMARY','LIFECYCLE'].map(s => 'SDK_BRIDGE_' + s).includes(bridge.code) ? bridge.code : 'BRIDGE_RESPONSE');
  stage = 'COMPARISON_VALIDATION';
  check(bridge.browserHash === result.ensembleSHA256 && bridge.browserSeed === result.selectedSeed, 'COMPARISON_VALIDATION');
  check(['EXACT','STRUCTURAL_DIFFERENCE','NUMERIC_WITHIN_DIAGNOSTIC_TOLERANCE','NUMERIC_BEYOND_DIAGNOSTIC_TOLERANCE'].includes(bridge.comparison.outcome), 'COMPARISON_VALIDATION');
  report = {ok:true, phase:'COMPLETE', atoms:receipt.atomCount, successful:result.attempts.filter(a => a.status === 'success').length,
    bindings:{captureSHA256:result.captureSHA256,graphSHA256:result.graphSHA256,
      browserEnsemble:bridge.browserHash,nativeEnsemble:bridge.nativeHash,
      browserCandidate:selection.candidate.candidateSHA256,nativeCandidate:bridge.nativeCandidate,
      browserSeed:bridge.browserSeed,nativeSeed:bridge.nativeSeed}, comparison:bridge.comparison};
} catch (error) {
  const codes = [...preflightCodes,'CREATE','ACQUIRE','ACQUISITION_HANDOFF','CHAIN_A','SOURCE_EXPORT','SOURCE_ORDER',
    'RUNTIME','PREPARE','SOURCE_BINDING','WORKBENCH_RUN','ARTIFACT_PARITY','SAVE','EXPORT','BRIDGE_TRANSPORT','BRIDGE_RESPONSE','COMPARISON_VALIDATION','SDK_AGENT','SDK_PARAMETERS','SDK_CAPTURE','SDK_GRAPH','SDK_ENSEMBLE','SDK_SEED','SDK_CANDIDATE',...['INPUT','INSPECT','BINDING','RUN','SUMMARY','LIFECYCLE'].map(s => 'SDK_BRIDGE_' + s),'PROVIDER_SCOPE'];
  const fallback = ['SAVE','EXPORT','BRIDGE_TRANSPORT','BRIDGE_RESPONSE','COMPARISON_VALIDATION'];
  report = {ok:false, phase:codes.includes(error?.message) ? error.message : fallback.includes(stage) ? stage : 'UNCLASSIFIED'};
} finally { globalThis.fetch = realFetch; }
await realFetch('/__genuine_chain_b_sdk_parity', {method:'POST', headers:{
  'Content-Type':'application/json','X-Fixture-Nonce':new URL(location.href).searchParams.get('nonce')
}, body:JSON.stringify(report)});
