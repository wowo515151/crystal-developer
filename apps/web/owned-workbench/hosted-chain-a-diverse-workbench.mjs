// Hosted-only genuine public acquisition. No provider body is sent to the host.
const check = (value, code) => { if (!value) throw Error(code); };
const wait = async (predicate, code) => {
  const deadline = performance.now() + 45000;
  while (!predicate()) {
    check(performance.now() < deadline, code);
    await new Promise(resolve => setTimeout(resolve, 25));
  }
};
const el = id => document.getElementById(id);
const part = name => el('chain-a-panel').querySelector('[data-part="' + name + '"]');
// Fixed before acquisition: small control, ionic salt, and a molecule whose
// formula has 45 atoms. Actual provider representations remain observations.
const cids = ['180','5234','5988'];
const allowed = new Set(cids.flatMap(cid => ['3d','2d'].map(d =>
  'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/' + cid + '/SDF?record_type=' + d)));
const realFetch = globalThis.fetch.bind(globalThis), seen = new Set();
globalThis.fetch = async (url, init = {}) => {
  const address = typeof url === 'string' ? url : url.url;
  const parsed = new URL(address, location.href);
  if (parsed.origin === location.origin) return realFetch(url, init);
  check(allowed.has(address) && !seen.has(address) && seen.size < 6, 'PROVIDER_SCOPE');
  seen.add(address);
  return realFetch(url, { ...init, redirect: 'error', credentials: 'omit' });
};
let report;
try {
  await import('/apps/web/owned-workbench/entry.mjs');
  el('title').value = 'Hosted genuine Chain A custody'; el('create').click();
  await wait(() => el('project-state').textContent.includes('revision 1'), 'CREATE');
  const projectId = el('project-id').value;
  check(projectId.startsWith('project:'), 'PROJECT_ID');
  el('chain-a-cids').value = cids.join(','); el('chain-a-acquire').click();
  await wait(() => el('chain-a-acquire-status').textContent.startsWith('Retained '), 'ACQUIRE');
  check(seen.size >= cids.length && !part('run').disabled, 'ACQUISITION_HANDOFF');
  part('run').click();
  await wait(() => part('status').textContent.startsWith('Completed '), 'RUN');
  for (const candidate of cids.slice(1)) {
    part('selection').value = candidate; part('selection').dispatchEvent(new Event('change'));
    check(part('selection').value === candidate && part('identity').textContent.length > 0 &&
      part('source').textContent.length > 0, 'SELECTION');
  }
  const choices = [...part('selection').options].filter(option => option.textContent.endsWith(' · succeeded'));
  check(choices.length > 0, 'NO_COMPLETED_3D');
  const cid = '180'; check(choices.some(option => option.value === cid), 'SELECTED_CID');
  check(cids.includes(cid), 'SELECTED_CID');
  part('selection').value = cid; part('selection').dispatchEvent(new Event('change'));
  const sourceText = part('source').textContent, identity = part('identity').textContent;
  const sourceHash = /SHA-256 ([0-9a-f]{64})/.exec(sourceText)?.[1];
  const artifactHash = /Native result SHA-256 ([0-9a-f]{64})/.exec(identity)?.[1];
  check(sourceHash && artifactHash && identity.includes('https://pubchem.ncbi.nlm.nih.gov/compound/' + cid) &&
    sourceText.includes('PubChem SDF text returned by maintained client') &&
    part('sites').children.length >= 2 && part('steps').children.length === 2 &&
    part('metrics').children.length > 0, 'INSPECTION');
  check(!part('save-evidence').disabled, 'SAVE_AVAILABLE'); part('save-evidence').click();
  await wait(() => part('status').textContent.startsWith('Evidence retained in '), 'SAVE');
  check(el('project-state').textContent.includes('revision 2') && el('project-id').value === projectId, 'COMMIT');
  el('open').click();
  await wait(() => el('status').textContent === 'Completed.' && !el('open').disabled, 'OPEN_PROJECT');
  check(el('project-id').value === projectId && el('project-state').textContent.includes('revision 2'), 'REOPEN_REVISION');
  el('inspect-chain-evidence').click();
  await wait(() => el('retained-chain-data').textContent.includes('integrity-checked-untrusted'), 'INSPECT_PROJECT');
  const retained = JSON.parse(el('retained-chain-data').textContent);
  check(retained.length === 1 && retained[0].owner === 'chain-a' &&
    retained[0].binding.selectedCid === cid && retained[0].binding.source.id === 'pubchem' + cid &&
    /^[0-9a-f]{64}$/.test(retained[0].binding.source.sha256) &&
    retained[0].binding.steps.at(-1).outputSHA256 === artifactHash && retained[0].trust === 'integrity-checked-untrusted', 'RETAINED_BINDING');
  el('show-chain-package').click();
  await wait(() => el('retained-chain-package').value.length > 0, 'SHOW_PACKAGE');
  const retainedText = el('retained-chain-package').value;
  const retainedCapture = JSON.parse(retainedText).entries.find(item => item.id === 'source').data;
  check(retainedCapture.records.find(row => row.cid === cid)?.sha256 === sourceHash, 'RETAINED_BINDING');
  part('export').click(); await wait(() => part('package').value.length > 0, 'EXPORT');
  const packageText = part('package').value;
  const pkg = JSON.parse(packageText), project = JSON.parse(pkg.entries.find(item => item.id === 'project').data);
  const study = project.revisions.at(-1).document.authoredRecords[0].study;
  check(study.selection.cid === cid && study.selection.artifactSHA256 === artifactHash &&
    study.capture.records.find(row => row.cid === cid)?.sha256 === sourceHash &&
    study.rows.find(row => row.cid === cid)?.geometry?.source.sha256 === retained[0].binding.source.sha256 &&
    study.counts.requested === cids.length && study.counts.scientificallyQualified === 0 &&
    JSON.parse(retainedText).entries.find(item => item.id === 'inputs').data.selection.cid === cid, 'EXPORT_BINDING');
  part('reopen').click();
  await wait(() => part('status').textContent.startsWith('Package integrity checked.'), 'REOPEN_PACKAGE');
  check(part('identity').textContent.includes('Imported result') && part('save-evidence').disabled &&
    part('selection').value === cid, 'INERT_IMPORT');
  const source = study.capture.records.find(row => row.cid === cid);
  check(source && /^[0-9a-f]{64}$/.test(source.sha256) && /^[0-9a-f]{64}$/.test(study.captureSHA256) &&
    study.capture.cids.join(',') === cids.join(',') && study.counts.requested === 3 &&
    study.counts.scientificallyQualified === 0, 'EXPORT_BINDING');
  const packageHash = [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(packageText)))];
  const outcomes = study.rows.map((row, index) => {
    const record = study.capture.records[index];
    check(row.cid === cids[index] && record.cid === row.cid, 'OUTCOME_BINDING');
    const captured = !('unavailable' in record);
    const reason = row.reason === null ? 'NONE' : row.reason === 'Provider-declared 3D required' ? 'NOT_3D'
      : row.reason === 'Atom count outside 2–32' ? 'ATOM_LIMIT' : row.status === 'unavailable' ? 'UNAVAILABLE' : 'OTHER';
    const count = captured ? Number(record.sdf.replace(/\r\n/g, '\n').split('\n')[3]?.slice(0, 3)) : NaN;
    return { cid: row.cid, status: row.status, reason, dimension: captured ? record.dimension : null,
      atomCount: Number.isSafeInteger(count) && count > 0 && count <= 999 ? count : null,
      sourceSHA256: captured ? record.sha256 : null };
  });
  report = { ok: true, phase: 'COMPLETE', acquisition: true, inspection: true, projectReopen: true,
    sourceBoundExport: true, inertReopen: true, requested: cids.length, selectedCID: cid,
    counts: study.counts, outcomes, coverage: { salt2D: outcomes[1].dimension === 2 && outcomes[1].reason === 'NOT_3D',
      sizeRejected: outcomes[2].reason === 'ATOM_LIMIT' }, captureSHA256: study.captureSHA256, sourceSHA256: source.sha256,
    packageSHA256: packageHash.map(b => b.toString(16).padStart(2, '0')).join('') };
} catch (error) {
  const codes = ['CREATE','PROJECT_ID','ACQUIRE','ACQUISITION_HANDOFF','RUN','NO_COMPLETED_3D','SELECTED_CID','SELECTION','OUTCOME_BINDING',
    'INSPECTION','SAVE_AVAILABLE','SAVE','COMMIT','OPEN_PROJECT','REOPEN_REVISION','INSPECT_PROJECT','RETAINED_BINDING',
    'SHOW_PACKAGE','EXPORT','EXPORT_BINDING','REOPEN_PACKAGE','INERT_IMPORT','PROVIDER_SCOPE'];
  report = { ok: false, phase: codes.includes(error?.message) ? error.message : 'UNCLASSIFIED' };
} finally { globalThis.fetch = realFetch; }
await realFetch('/__chain_a_diverse_workbench', { method: 'POST', headers: {
  'Content-Type': 'application/json', 'X-Fixture-Nonce': new URL(location.href).searchParams.get('nonce')
}, body: JSON.stringify(report) });
