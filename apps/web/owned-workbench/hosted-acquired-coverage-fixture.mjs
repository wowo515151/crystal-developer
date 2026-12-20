// Hosted-only authored provider responses. The maintained UI, client and executor remain real.
const check = (v, code) => { if (!v) throw Error(code); };
const wait = async test => {
  const until = performance.now() + 20000;
  while (!test()) { check(performance.now() < until, 'TIMEOUT'); await new Promise(r => setTimeout(r, 20)); }
};
const el = id => document.getElementById(id);
const a = name => el('chain-a-panel').querySelector('[data-part="' + name + '"]');
const c = name => el('chain-campaign-panel').querySelector('[data-part="' + name + '"]');
const nativeFetch = fetch.bind(globalThis), calls = [];
globalThis.fetch = async (url, init) => {
  const u = new URL(typeof url === 'string' ? url : url.url, location.href);
  if (u.origin === 'https://pubchem.ncbi.nlm.nih.gov') {
    const match = new RegExp('^/rest/pug/compound/cid/(11|12|13|14|15|16)/SDF$').exec(u.pathname);
    check(match, 'PROVIDER_PATH');
    const cid = match[1], dim = u.searchParams.get('record_type'); calls.push(cid + ':' + dim);
    if (cid === '13' || (cid === '12' && dim === '3d')) return new Response('', {status:404});
    const count = cid === '14' ? 33 : 3;
    const atoms = Array.from({length:count}, (_, i) => [cid === '16' ? 2*i : i, i % 2, 0].map(x => x.toFixed(4).padStart(10)).join('') + ' C');
    return new Response([cid, 'Authored synthetic fixture ' + (dim === '2d' ? '2D' : '3D'), '',
      String(count).padStart(3) + '  0  0  0  0  0            999 V2000', ...atoms, 'M  END',
      '> <PUBCHEM_COMPOUND_CID>', cid, '', '$$$$', ''].join('\n'), {status:200});
  }
  check(u.origin === location.origin, 'EXTERNAL'); return nativeFetch(url, init);
};
const digest = crypto.subtle.digest.bind(crypto.subtle);
let gate;
crypto.subtle.digest = async (algorithm, bytes) => {
  const current = gate;
  const hold = current && c('status').textContent.startsWith('Settled cid11');
  const result = await digest(algorithm, bytes);
  if (hold && gate === current) { gate = null; current.enter(); await current.released; }
  return result;
};
function holdAfterFirst() {
  let enter, release;
  const entered = new Promise(r => { enter = r; }), released = new Promise(r => { release = r; });
  gate = {enter, released}; return {entered, release};
}
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
async function acquire(ids, count) {
  el('chain-a-cids').value = ids; el('chain-a-acquire').click();
  await wait(() => el('chain-a-acquire-status').textContent.startsWith('Retained '));
  a('run').click(); await wait(() => a('status').textContent.startsWith('Completed '));
  check(a('status').textContent.includes(count), 'A_RUN');
}
async function exportCampaign() {
  c('project').value = ''; c('export').click();
  await wait(() => c('status').textContent === 'Project JSON ready to copy.' || c('status').textContent.startsWith('Export rejected:'));
  check(c('status').textContent === 'Project JSON ready to copy.', 'EXPORT');
  return c('project').value;
}
const evidence = text => JSON.parse(text).revisions.at(-1).document.authoredRecords[0].evidence;
const selected = cid => {
  c('selection').value = 'cid' + cid; c('selection').dispatchEvent(new Event('change'));
  return JSON.parse(c('selected').textContent);
};
async function runCampaign() {
  c('run-acquired').click();
  await wait(() => c('status').textContent === 'Campaign retained. Inspect coverage and row outcomes.' ||
    c('status').textContent.startsWith('Operation rejected:'));
  check(c('status').textContent.startsWith('Campaign retained.'), 'CAMPAIGN');
}
let phase = 'IMPORT', report;
try {
  await import('/apps/web/owned-workbench/entry.mjs');
  phase = 'MIXED'; await acquire('11,12,13', '1 of 3'); await runCampaign();
  const text = await exportCampaign(), first = evidence(text);
  check(first.schemaVersion === 2 && first.scope === 'acquired-finite-point-distances' &&
    same(first.acquiredCoverage.map(x => x.status), ['succeeded','ineligible','unavailable']) &&
    first.manifest.acquisition.study.selection.cid === '11' && first.manifest.entries.length === 1 &&
    first.acquiredCoverage[0].artifactSHA256 === first.rows[0].result.outputs[0].artifact.sha256, 'COVERAGE');
  const stageReport = JSON.parse(c('stages').textContent);
  check(same(stageReport.stages, {requested:3, acquired:2, normalized:1, eligible:1, attempted:1, completed:1,
    converged:null, scientificallyQualified:0}) && stageReport.convergence === 'not-applicable-no-convergence-test' &&
    stageReport.terminal.succeeded === 1 && stageReport.terminal.ineligible === 1 && stageReport.terminal.unavailable === 1 &&
    stageReport.rows.length === 3 && !c('stage-details').hidden, 'STAGE_MIXED');
  const rejected = selected('12');
  check(rejected.coverage.status === 'ineligible' && rejected.source.dimension === 2 && rejected.result === null &&
    !('sdf' in rejected.source), 'SELECTION');
  c('project').value = text; c('reopen').click();
  await wait(() => c('status').textContent.startsWith('Imported evidence checked') || c('status').textContent.startsWith('Project rejected:'));
  check(c('status').textContent.startsWith('Imported evidence checked'),
    'REOPEN_' + c('status').textContent.replace(/[^A-Za-z0-9]+/g, '_').slice(0, 100));
  check(c('resume').disabled, 'REOPEN_RESUME');
  check(c('coverage').textContent.startsWith('Imported, untrusted'), 'REOPEN_TRUST');
  check(same(evidence(await exportCampaign()), first) && same(JSON.parse(c('stages').textContent), stageReport), 'REOPEN_REEXPORT');
  phase = 'IMPORTED_A';
  a('export').click(); await wait(() => a('status').textContent.startsWith('Portable JSON ready in the text field.'));
  a('reopen').click(); await wait(() => a('status').textContent.startsWith('Package integrity checked.') ||
    a('status').textContent.startsWith('Package rejected:'));
  check(a('status').textContent.startsWith('Package integrity checked.'),
    'A_' + a('status').textContent.replace(/[^A-Za-z0-9]+/g, '_').slice(0, 100));
  c('run-acquired').click(); await wait(() => c('status').textContent.startsWith('Operation rejected:'));
  phase = 'LIMIT'; await acquire('14,11', '1 of 2'); await runCampaign();
  const limit = evidence(await exportCampaign());
  check(same(limit.acquiredCoverage.map(x => x.status), ['ineligible','succeeded']) &&
    limit.acquiredCoverage[0].reason.includes('outside 2\u201332'), 'LIMIT');
  const limitReport = JSON.parse(c('stages').textContent);
  check(limitReport.stages.acquired === 2 && limitReport.stages.normalized === 1 &&
    limitReport.terminal.ineligible === 1, 'STAGE_LIMIT');
  phase = 'DUPLICATE'; await acquire('11,15,13', '2 of 3'); await runCampaign();
  const duplicate = JSON.parse(c('stages').textContent);
  check(duplicate.stages.requested === 3 && duplicate.stages.normalized === 2 &&
    duplicate.stages.eligible === 2 && duplicate.stages.attempted === 1 &&
    duplicate.terminal.duplicate === 1 && duplicate.rows[1].duplicateOf === 'cid11', 'STAGE_DUPLICATE');
  phase = 'CANCEL'; await acquire('11,16,13', '2 of 3');
  const hold = holdAfterFirst(); c('run-acquired').click();
  await Promise.race([hold.entered, new Promise((_, reject) => setTimeout(() => reject(Error('HOLD_TIMEOUT')), 15000))]);
  check(!c('cancel').disabled, 'CANCEL_WINDOW'); c('cancel').click(); hold.release();
  await wait(() => c('status').textContent === 'Campaign retained. Inspect coverage and row outcomes.');
  const partial = evidence(await exportCampaign());
  check(same(partial.acquiredCoverage.map(x => x.status), ['succeeded','skipped','unavailable']) &&
    !c('resume').disabled, 'PARTIAL');
  const partialReport = JSON.parse(c('stages').textContent);
  check(partialReport.stages.attempted === 1 && partialReport.terminal.skipped === 1 &&
    partialReport.terminal.unavailable === 1, 'STAGE_PARTIAL');
  c('resume').click(); await wait(() => c('status').textContent === 'Campaign retained. Inspect coverage and row outcomes.');
  const resumed = evidence(await exportCampaign());
  check(same(resumed.acquiredCoverage.map(x => x.status), ['succeeded','succeeded','unavailable']) &&
    same(partial.rows[0], resumed.rows[0]) && c('resume').disabled, 'RESUME');
  const resumedReport = JSON.parse(c('stages').textContent);
  check(resumedReport.stages.attempted === 2 && resumedReport.terminal.succeeded === 2 &&
    resumedReport.terminal.unavailable === 1, 'STAGE_RESUMED');
  report = {coverageVerified:true, duplicateVerified:true, ok:true, syntheticProvider:true, mixed:['succeeded','ineligible','unavailable'],
    limit:['ineligible','succeeded'], partial:['succeeded','skipped','unavailable'],
    resumed:['succeeded','succeeded','unavailable'], importedDenied:true, selectedSourceBound:true,
    retainedPrior:true, calls, manifestSHA256:first.manifestSHA256, evidenceSHA256:first.evidenceSHA256,
    resumedSHA256:resumed.evidenceSHA256};
} catch (error) { report = {ok:false, phase, code:String(error.message).slice(0,120)}; }
await fetch('/__acquired_campaign_result', {method:'POST', headers:{'Content-Type':'application/json',
  'X-Fixture-Nonce':new URL(location.href).searchParams.get('nonce')}, body:JSON.stringify(report)});
