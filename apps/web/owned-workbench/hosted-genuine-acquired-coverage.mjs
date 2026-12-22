// Genuine public data stays in the browser and its temporary IndexedDB profile.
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
const a = name => part('chain-a', name), campaign = name => part('chain-campaign', name);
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
  el('title').value = 'Hosted genuine acquired coverage'; el('create').click();
  await wait(() => el('project-state').textContent.includes('revision 1'), 'CREATE');
  const projectId = el('project-id').value;
  el('chain-a-cids').value = cids.join(','); el('chain-a-acquire').click();
  await wait(() => el('chain-a-acquire-status').textContent.startsWith('Retained '), 'ACQUIRE');
  check(seen.size >= cids.length && !a('run').disabled, 'ACQUISITION_HANDOFF');
  a('run').click(); await wait(() => a('status').textContent.startsWith('Completed '), 'CHAIN_A');
  a('export').click(); await wait(() => a('package').value.length > 0, 'SOURCE_EXPORT');
  const sourcePackage = JSON.parse(a('package').value);
  const sourceProject = JSON.parse(sourcePackage.entries.find(item => item.id === 'project').data);
  const study = sourceProject.revisions.at(-1).document.authoredRecords[0].study;
  check(JSON.stringify(study.capture.cids) === JSON.stringify(cids) && study.rows.length === cids.length, 'SOURCE_ORDER');
  check(!campaign('run-acquired').disabled, 'CAMPAIGN_HANDOFF'); campaign('run-acquired').click();
  await wait(() => campaign('status').textContent.startsWith('Campaign retained.'), 'CAMPAIGN');
  const coverage = JSON.parse(campaign('stages').textContent), stages = coverage.stages, terminal = coverage.terminal;
  const statuses = ['succeeded','unavailable','ineligible','validation-failed','operator-failed','cancelled','skipped','duplicate'];
  check(stages.requested === cids.length && stages.scientificallyQualified === 0 && stages.converged === null &&
    coverage.convergence === 'not-applicable-no-convergence-test' && coverage.rows.length === cids.length &&
    statuses.every(s => Number.isSafeInteger(terminal[s]) && terminal[s] >= 0) &&
    statuses.reduce((n, s) => n + terminal[s], 0) === cids.length &&
    0 <= stages.completed && stages.completed <= stages.attempted && stages.attempted <= stages.eligible &&
    stages.eligible <= stages.normalized && stages.normalized <= stages.acquired && stages.acquired <= stages.requested &&
    stages.completed > 0 && terminal.succeeded === stages.completed, 'STAGES');
  check(coverage.rows.every((row, index) => {
    const capture = study.capture.records[index];
    return row.cid === cids[index] && row.sourceSHA256 === ('unavailable' in capture ? null : capture.sha256) &&
      statuses.includes(row.status) && (row.status !== 'duplicate' || typeof row.duplicateOf === 'string');
  }), 'ROW_BINDINGS');
  check(stages.acquired === study.capture.records.filter(row => !('unavailable' in row)).length &&
    coverage.rows.filter(row => row.selected).length === 1 &&
    coverage.rows.find(row => row.selected).cid === study.selection.cid, 'SOURCE_BINDINGS');
  const identity = JSON.parse(campaign('identity').textContent);
  check(identity.sourceCaptureSHA256 === study.captureSHA256 && identity.sourceSelection.cid === study.selection.cid &&
    el('chain-campaign-panel').querySelectorAll('[data-part="rows"] > li').length === cids.length + stages.normalized, 'DISPLAY');
  campaign('selection').value = 'cid' + cids.at(-1); campaign('selection').dispatchEvent(new Event('change'));
  check(JSON.parse(campaign('selected').textContent).coverage.cid === cids.at(-1), 'SELECTION');
  campaign('save-evidence').click();
  await wait(() => campaign('status').textContent.startsWith('Evidence retained in '), 'SAVE');
  check(el('project-state').textContent.includes('revision 2'), 'COMMIT');
  el('open').click(); await wait(() => el('status').textContent === 'Completed.' && !el('open').disabled, 'OPEN');
  check(el('project-id').value === projectId && el('project-state').textContent.includes('revision 2'), 'REVISION');
  el('inspect-chain-evidence').click();
  await wait(() => el('retained-chain-data').textContent.includes('chain-campaign'), 'INSPECT_SAVED');
  const retained = JSON.parse(el('retained-chain-data').textContent).find(row => row.owner === 'chain-campaign');
  check(retained?.trust === 'integrity-checked-untrusted' && retained.binding.sourceCaptureSHA256 === study.captureSHA256, 'RETAINED');
  campaign('export').click(); await wait(() => campaign('project').value.length > 0, 'EXPORT');
  const project = JSON.parse(campaign('project').value), evidence = project.revisions.at(-1).document.authoredRecords[0].evidence;
  check(evidence.manifest.acquisition.captureSHA256 === study.captureSHA256 &&
    JSON.stringify(evidence.acquiredCoverage.map(row => row.cid)) === JSON.stringify(cids) &&
    JSON.stringify(evidence.acquiredCoverage.map(row => row.status)) === JSON.stringify(coverage.rows.map(row => row.status)), 'EXPORT_BINDINGS');
  campaign('reopen').click(); await wait(() => campaign('status').textContent.startsWith('Imported evidence checked'), 'REOPEN');
  check(JSON.stringify(JSON.parse(campaign('stages').textContent)) === JSON.stringify(coverage) &&
    campaign('resume').disabled && campaign('save-evidence').disabled, 'INERT');
  report = { ok: true, phase: 'COMPLETE', stages, terminal };
} catch (error) {
  const codes = ['CREATE','ACQUIRE','ACQUISITION_HANDOFF','CHAIN_A','SOURCE_EXPORT','SOURCE_ORDER','CAMPAIGN_HANDOFF',
    'CAMPAIGN','STAGES','ROW_BINDINGS','SOURCE_BINDINGS','DISPLAY','SELECTION','SAVE','COMMIT','OPEN','REVISION',
    'INSPECT_SAVED','RETAINED','EXPORT','EXPORT_BINDINGS','REOPEN','INERT','PROVIDER_SCOPE'];
  report = { ok: false, phase: codes.includes(error?.message) ? error.message : 'UNCLASSIFIED' };
} finally { globalThis.fetch = realFetch; }
await realFetch('/__genuine_acquired_coverage', { method: 'POST', headers: {
  'Content-Type': 'application/json', 'X-Fixture-Nonce': new URL(location.href).searchParams.get('nonce')
}, body: JSON.stringify(report) });
