// Genuine provider data remains in the temporary browser profile. No body is reported.
const check = (value, code) => { if (!value) throw Error(code); };
const wait = async (predicate, code) => {
  const deadline = performance.now() + 45000;
  while (!predicate()) {
    check(performance.now() < deadline, code);
    await new Promise(resolve => setTimeout(resolve, 25));
  }
};
const el = id => document.getElementById(id);
const part = (root, name) => el(root + '-panel').querySelector('[data-part="' + name + '"]');
const a = name => part('chain-a', name), d = name => part('chain-d', name);
const cids = ['180','887','2519'];
const allowed = new Set(cids.flatMap(cid => ['3d','2d'].map(d =>
  'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/' + cid + '/SDF?record_type=' + d)));
const realFetch = globalThis.fetch.bind(globalThis), seen = new Set();
globalThis.fetch = (url, init = {}) => {
  const address = typeof url === 'string' ? url : url.url, parsed = new URL(address, location.href);
  if (parsed.origin === location.origin) return realFetch(url, init);
  check(allowed.has(address) && !seen.has(address) && seen.size < 6, 'PROVIDER_SCOPE');
  seen.add(address); return realFetch(url, { ...init, redirect: 'error', credentials: 'omit' });
};
let report;
try {
  await import('/apps/web/owned-workbench/entry.mjs');
  el('title').value = 'Hosted genuine relative network'; el('create').click();
  await wait(() => el('project-state').textContent.includes('revision 1'), 'CREATE');
  const projectId = el('project-id').value;
  el('chain-a-cids').value = cids.join(','); el('chain-a-acquire').click();
  await wait(() => el('chain-a-acquire-status').textContent.startsWith('Retained '), 'ACQUIRE');
  a('run').click(); await wait(() => a('status').textContent.startsWith('Completed '), 'CHAIN_A');
  a('export').click(); await wait(() => a('package').value.length > 0, 'SOURCE_EXPORT');
  const sourcePackage = JSON.parse(a('package').value);
  const sourceProject = JSON.parse(sourcePackage.entries.find(item => item.id === 'project').data);
  const study = sourceProject.revisions.at(-1).document.authoredRecords[0].study;
  check(JSON.stringify(study.capture.cids) === JSON.stringify(cids), 'SOURCE_ORDER');
  const capture = study.capture.records.find(row => row.cid === '180');
  check(capture && !('unavailable' in capture), 'SELECT_CAPTURE');
  d('capture-cid').value = '180'; d('capture-cid').dispatchEvent(new Event('change'));
  d('prepare-capture').click();
  await wait(() => d('capture-status').textContent.startsWith('Prepared CID 180 '), 'PREPARE');
  check(d('capture-status').textContent.includes(capture.sha256), 'CAPTURE_BINDING');
  d('run-capture').click();
  await wait(() => d('status').textContent === 'Result retained. Inspect step outcomes.', 'RUN');
  const baseline = JSON.parse(d('source').textContent);
  check(baseline.capture.cid === '180' && baseline.capture.sha256 === capture.sha256 &&
    baseline.geometry.source.sha256 && baseline.source.representation === 'retained-pubchem-sdf@1', 'BASELINE');
  d('cutoff').value = '3'; d('compare').click();
  await wait(() => d('status').textContent === 'Comparison completed. Inspect retained outcomes.', 'COMPARE');
  const comparison = JSON.parse(d('comparison').textContent);
  check(comparison.length === 2 && comparison.every(row => row.source.sha256 === baseline.source.sha256 &&
    JSON.stringify(row.siteIds) === JSON.stringify(baseline.parameters.siteIds) && Array.isArray(row.receipts)) &&
    comparison[0].cutoffAngstrom !== comparison[1].cutoffAngstrom, 'COMPARISON_BINDING');
  d('alternative').value = '1'; d('alternative').dispatchEvent(new Event('change'));
  d('save-evidence').click();
  await wait(() => d('status').textContent.startsWith('Native D evidence and build binding retained'), 'SAVE');
  check(el('project-state').textContent.includes('revision 2'), 'COMMIT');
  el('open').click(); await wait(() => el('status').textContent === 'Completed.' && !el('open').disabled, 'OPEN');
  check(el('project-id').value === projectId && el('project-state').textContent.includes('revision 2'), 'REVISION');
  el('inspect-chain-evidence').click();
  await wait(() => el('retained-chain-data').textContent.includes('chain-d'), 'INSPECT_SAVED');
  const retained = JSON.parse(el('retained-chain-data').textContent).find(row => row.owner === 'chain-d');
  check(retained?.trust === 'integrity-checked-untrusted' && retained.binding.source.sha256 === baseline.source.sha256,
    'RETAINED');
  d('export').click(); await wait(() => d('project').value.length > 0, 'EXPORT');
  const project = JSON.parse(d('project').value);
  const result = project.revisions.at(-1).document.authoredRecords[0].result;
  check(result.inputs.record.capture.sha256 === capture.sha256 && result.inputs.record.source.sha256 === baseline.source.sha256 &&
    result.definition.nodes[0].parameters.cutoffAngstrom === 3 && result.results.length > 0, 'EXPORT_BINDINGS');
  d('reopen').click(); await wait(() => d('status').textContent.startsWith('Imported evidence inspected.'), 'REOPEN');
  check(d('save-evidence').disabled && d('compare').disabled && d('identity').textContent.startsWith('Imported, untrusted'), 'INERT');
  report = { ok: true, phase: 'COMPLETE' };
} catch (error) {
  const codes = ['CREATE','ACQUIRE','CHAIN_A','SOURCE_EXPORT','SOURCE_ORDER','SELECT_CAPTURE','PREPARE','CAPTURE_BINDING',
    'RUN','BASELINE','COMPARE','COMPARISON_BINDING','SAVE','COMMIT','OPEN','REVISION','INSPECT_SAVED','RETAINED',
    'EXPORT','EXPORT_BINDINGS','REOPEN','INERT','PROVIDER_SCOPE'];
  report = { ok: false, phase: codes.includes(error?.message) ? error.message : 'UNCLASSIFIED' };
} finally { globalThis.fetch = realFetch; }
await realFetch('/__genuine_chain_d', { method: 'POST', headers: {
  'Content-Type': 'application/json', 'X-Fixture-Nonce': new URL(location.href).searchParams.get('nonce')
}, body: JSON.stringify(report) });
