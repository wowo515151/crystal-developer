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
  const request = JSON.parse(b('capture').value), receipt = JSON.parse(b('preflight').textContent);
  check(request.cid === cid && request.sha256 === capture.records[0].sha256 && receipt.captureSHA256 === request.sha256, 'SOURCE_BINDING');
  const originalCapture = b('capture').value;
  b('capture').value = '{invalid'; b('capture').dispatchEvent(new Event('input'));
  check(b('inspect-smiles').disabled && b('smiles-receipt').textContent === '', 'SMILES_NEGATIVE');
  b('capture').value = originalCapture; b('capture').dispatchEvent(new Event('input')); b('prepare').click();
  await wait(() => !b('inspect-smiles').disabled, 'SMILES_PREPARE');
  b('inspect-smiles').click();
  await wait(() => b('status').textContent === 'Mapped SMILES roundtrip inspected. Coordinates are not carried.' ||
    b('status').textContent.startsWith('Mapped SMILES roundtrip unavailable'), 'SMILES_STATUS');
  for (const phase of ['SOURCE','SERIALIZE','PARSE','MAP','MAP_API','MAP_COUNT','MAP_TAG','MAP_COVERAGE','GRAPH','DIGEST']) {
    if (b('status').textContent === 'Mapped SMILES roundtrip unavailable or rejected. SMILES_' + phase) throw Error('SMILES_' + phase);
  }
  check(b('status').textContent.startsWith('Mapped SMILES roundtrip inspected.'), 'SMILES_STATUS');
  const bridge = JSON.parse(b('smiles-receipt').textContent);
  const digest = Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(bridge.smiles))),
    x => x.toString(16).padStart(2,'0')).join('');
  check(bridge.kind === 'captured-mapped-smiles@1' && bridge.transform === 'ocl-isomeric-smiles-mapped-roundtrip@1' &&
    bridge.captureSHA256 === request.sha256 && bridge.graphSHA256 === receipt.graphSHA256 &&
    bridge.molBlockSHA256 === receipt.molBlockSHA256 && bridge.smilesSHA256 === digest &&
    bridge.sourceCaptureTrust === 'caller-supplied-unverified' && bridge.scientificQualification === false &&
    bridge.coordinates === 'not-carried' && bridge.sourceToSmiles.length === receipt.atomCount &&
    new Set(bridge.sourceToSmiles).size === receipt.atomCount &&
    bridge.sourceToSmiles.every(i => Number.isSafeInteger(i) && i >= 0 && i < receipt.atomCount), 'SMILES_BINDING');
  b('run').click(); await wait(() => b('status').textContent === 'Ensemble retained. Inspect attempt outcomes.', 'RUN');
  const result = JSON.parse(b('result').textContent);
  check(result.trust === 'native-produced' && result.sourceCaptureTrust === 'caller-supplied-unverified' &&
    result.scientificQualification === false && result.attempts.length === 2, 'RESULT');
  check(result.selectedSeed !== null && result.outcome === 'sampled-candidates' && !b('export-candidate').disabled, 'NO_CANDIDATE');
  b('export-candidate').click(); await wait(() => b('selection').value.length > 0, 'CANDIDATE');
  const selected = JSON.parse(b('selection').value);
  // Compare the declared fields, independent of JSON property order, as the evidence contract does.
  const sameOptions = (a,b) => a && b && Object.keys(a).length === 3 && Object.keys(b).length === 3 &&
    ['forceFieldTable','maxIterations','conformerCount'].every(k => Object.hasOwn(a,k) && Object.hasOwn(b,k) && a[k] === b[k]);
  check(sameOptions(result.parameters, enteredOptions) && sameOptions(receipt.options, enteredOptions) &&
    sameOptions(selected.parameters, result.parameters), 'PARAMETER_BINDING');
  check(selected.method === result.method && selected.frame === result.frame &&
    selected.graphSHA256 === receipt.graphSHA256, 'METHOD_GRAPH_BINDING');
  check(selected.candidate.seed === result.selectedSeed && selected.ensembleSHA256 === result.ensembleSHA256 &&
    selected.captureSHA256 === request.sha256 && selected.candidate.candidateSHA256 ===
      result.attempts.find(row => row.seed === result.selectedSeed).candidateSHA256, 'SELECTED_BINDING');
  b('save-evidence').click(); await wait(() => b('status').textContent.startsWith('Fresh B evidence retained · '), 'SAVE');
  check(el('project-state').textContent.includes('revision 2'), 'COMMIT');
  el('open').click(); await wait(() => el('status').textContent === 'Completed.' && !el('open').disabled, 'OPEN');
  check(el('project-id').value === projectId && el('project-state').textContent.includes('revision 2'), 'REVISION');
  el('inspect-chain-evidence').click();
  await wait(() => el('retained-chain-data').textContent.includes('chain-b'), 'INSPECT_SAVED');
  const retained = JSON.parse(el('retained-chain-data').textContent).find(row => row.owner === 'chain-b');
  check(retained.trust === 'integrity-checked-untrusted' && retained.binding.inputs.captureSHA256 === request.sha256 &&
    retained.binding.events.artifactSHA256 === selected.ensembleSHA256 &&
    retained.binding.inputs.graphSHA256 === receipt.graphSHA256 && retained.binding.inputs.method === selected.method &&
    retained.binding.inputs.frame === selected.frame && sameOptions(retained.binding.inputs.parameters, enteredOptions) &&
    /^[0-9a-f]{64}$/.test(retained.binding.inputs.definitionSHA256) &&
    /^[0-9a-f]{64}$/.test(retained.binding.inputs.inputsSHA256), 'RETAINED');
  b('export-project').click(); const project = b('project').value;
  check(project.length > 0, 'EXPORT');
  b('inspect').click(); await wait(() => b('status').textContent.startsWith('Imported evidence inspected.'), 'REOPEN');
  check(JSON.parse(b('result').textContent).trust === 'integrity-checked-untrusted' &&
    b('save-evidence').disabled && b('selection').value === '', 'INERT');
  b('export-candidate').click(); await wait(() => b('selection').value.length > 0, 'INERT_SELECTION');
  check(JSON.parse(b('selection').value).candidate.candidateSHA256 === selected.candidate.candidateSHA256, 'INERT_BINDING');
  report = { ok:true, phase:'COMPLETE', attempts:result.attempts.length,
    successful:result.attempts.filter(row => row.status === 'success').length };
} catch (error) {
  const codes = [...preflightCodes, 'CREATE','ACQUIRE','ACQUISITION_HANDOFF','CHAIN_A','SOURCE_EXPORT','SOURCE_ORDER','RUNTIME',
    'PREPARE','SOURCE_BINDING','RUN','RESULT','NO_CANDIDATE','CANDIDATE','SELECTED_BINDING','SAVE','COMMIT','OPEN',
    'SMILES_NEGATIVE','SMILES_PREPARE','SMILES_STATUS','SMILES_BINDING','PARAMETER_BINDING','METHOD_GRAPH_BINDING','REVISION','INSPECT_SAVED','RETAINED','EXPORT','REOPEN','INERT','INERT_SELECTION','INERT_BINDING','PROVIDER_SCOPE'];
  codes.push(...['SOURCE','SERIALIZE','PARSE','MAP','MAP_API','MAP_COUNT','MAP_TAG','MAP_COVERAGE','GRAPH','DIGEST'].map(phase => 'SMILES_' + phase));
  report = { ok:false, phase:codes.includes(error?.message) ? error.message : 'UNCLASSIFIED' };
} finally { globalThis.fetch = realFetch; }
await realFetch('/__genuine_chain_b_mapped_smiles', { method:'POST', headers:{
  'Content-Type':'application/json','X-Fixture-Nonce':new URL(location.href).searchParams.get('nonce')
}, body:JSON.stringify(report) });
