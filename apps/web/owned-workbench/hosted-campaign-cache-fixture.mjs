// Real owned-workbench and standalone entry points, with declared synthetic points only.
let failedCheck = 'UNEXPECTED';
const check = (condition, code) => {
  if (!condition) { failedCheck = code; throw Error(code); }
};
async function waitForRetained(p) {
  await wait(() => status(p).startsWith('Campaign retained.') || status(p).startsWith('Operation rejected:'));
  check(status(p) === 'Campaign retained. Inspect coverage and row outcomes.', 'RETAINED_STATUS');
}
const wait = async test => {
  const end = performance.now() + 20000;
  while (!test()) { check(performance.now() < end, 'WAIT'); await new Promise(r => setTimeout(r, 20)); }
};
const panel = root => name => root.querySelector('[data-part="' + name + '"]');
const status = p => p('status').textContent;
const cache = p => {
  const text = p('cache-status').textContent, result = {};
  for (const key of ['entries','bytes','hits','misses','evictions','computations']) {
    const match = new RegExp('(?:^| · )' + key + ': (\\d+)').exec(text);
    check(match, 'CACHE_COUNTER'); result[key] = Number(match[1]);
  }
  return result;
};
async function run(p) {
  p('run').click();
  await wait(() => status(p).startsWith('Campaign retained.') || status(p).startsWith('Operation rejected:'));
  check(status(p).startsWith('Campaign retained.'), 'RUN');
}
async function exported(p) {
  const field = p('project'), button = p('export');
  check(!button.disabled, 'EXPORT');
  // Clearing the cache leaves the previous success message visible. Only
  // a new write into the emptied field can satisfy this export.
  field.value = '';
  button.click();
  await wait(() => (field.value.length > 0 && status(p) === 'Project JSON ready to copy.') ||
    status(p).startsWith('Export rejected:'));
  check(status(p) === 'Project JSON ready to copy.', 'EXPORT');
  const text = field.value;
  return { text, evidence: JSON.parse(text).revisions.at(-1).document.authoredRecords[0].evidence };
}
function selectCache(p, enabled) {
  check(!p('cache-enabled').disabled, 'CACHE_CONTROL');
  p('cache-enabled').checked = enabled;
  p('cache-enabled').dispatchEvent(new Event('change', { bubbles: true }));
  check(p('cache-enabled').checked === enabled, 'CACHE_SELECTION');
}
const same = (a,b) => JSON.stringify(a) === JSON.stringify(b);
function denominator(p) {
  const match = /^Local campaign · (\d+) requested · (\d+) executable ·/.exec(p('coverage').textContent);
  check(match, 'DENOMINATOR');
  return { requested: Number(match[1]), executable: Number(match[2]) };
}
function checkDenominator(p) {
  const value = denominator(p);
  check(value.requested === 5 && value.executable === 5, 'DENOMINATOR');
  return value;
}
function acquiredDenominator(p) {
  const match = /^Local campaign · (\d+) requested · (\d+) executable ·/.exec(p('coverage').textContent);
  check(match && Number(match[1]) === 4 && Number(match[2]) === 2, 'ACQUIRED_DENOMINATOR');
  return { requested: 4, executable: 2 };
}
// These measurements use the live DOM completion events, without the fixture's
// 20 ms polling delay. The authored capture is fixed and already in the study.
function measureAction(p, action, ready) {
  const button = p(action), target = p('status');
  check(!button.disabled, 'MEASURE_CONTROL');
  return new Promise((resolve, reject) => {
    const observer = new MutationObserver(() => {
      if (ready()) finish(true);
      else if (/^(Operation|Export) rejected:/.test(status(p))) finish(false);
    });
    const limit = setTimeout(() => finish(false), 10000);
    function finish(ok) {
      observer.disconnect(); clearTimeout(limit);
      if (ok) resolve();
      else { failedCheck = 'MEASURE_ACTION'; reject(Error(failedCheck)); }
    }
    observer.observe(target, { subtree:true, childList:true, characterData:true });
    button.click();
  });
}

async function measureAcquired(p, reference) {
  const samples = [], encoder = new TextEncoder();
  const digest = reference.evidenceSHA256;
  for (let pair = 0; pair < 3; pair++) {
    p('cache-clear').click();
    let prior = cache(p);
    check(prior.entries === 0 && prior.bytes === 0, 'MEASURE_EMPTY');
    for (const mode of ['empty', 'reuse']) {
      const project = p('project');
      project.value = '';
      const start = performance.now();
      await measureAction(p, 'run-acquired', () => status(p).startsWith('Campaign retained.'));
      const retained = performance.now();
      await measureAction(p, 'export', () => project.value.length > 0 && status(p) === 'Project JSON ready to copy.');
      const bytes = encoder.encode(project.value).byteLength;
      check(bytes > 0 && bytes <= 1048576, 'MEASURE_BOUNDS');
      const evidence = JSON.parse(project.value).revisions.at(-1).document.authoredRecords[0].evidence;
      const end = performance.now();
      const current = cache(p), denominator = acquiredDenominator(p);
      const statuses = evidence.acquiredCoverage.map(row => row.status);
      const completed = statuses.filter(value => value === 'succeeded').length;
      const hits = current.hits - prior.hits, computations = current.computations - prior.computations;
      check(same(statuses, ['succeeded','ineligible','unavailable','succeeded']) &&
        evidence.manifest.policy.concurrency === 1 && evidence.evidenceSHA256 === digest &&
        same(evidence.rows, reference.rows) && completed === denominator.executable, 'MEASURE_IDENTITY');
      check(current.entries === 4 && current.bytes > 0 && current.bytes <= 1048576 &&
        current.evictions === prior.evictions && hits === (mode === 'empty' ? 0 : 4) &&
        computations === (mode === 'empty' ? 4 : 0), 'MEASURE_BOUNDS');
      samples.push({ pair, mode, ...denominator, completed, hits, computations, cacheBytes:current.bytes, bytes,
        retainedUs:Math.round((retained - start) * 1000), totalUs:Math.round((end - start) * 1000),
        evidenceSHA256:evidence.evidenceSHA256 });
      prior = current;
    }
  }
  p('cache-clear').click();
  check(cache(p).entries === 0 && cache(p).bytes === 0, 'MEASURE_EMPTY');
  return { samples, digest };
}

async function acquiredCacheCase() {
  phase = 'ACQUIRED_CACHE_SETUP';
  const { ChainAController } = await import('/packages/chains/src/chain-a-controller.js');
  const { mountChainCampaign } = await import('/apps/web/chain-campaign/view.mjs');
  const record = async (cid, dimension, scale) => {
    const atoms = [[0,0,0],[scale,0,0],[scale,scale,0]].map(row =>
      row.map(value => value.toFixed(4).padStart(10)).join('') + ' C');
    const sdf = [cid, 'Authored synthetic fixture ' + dimension + 'D', '', '  3  0 V2000', ...atoms,
      'M  END', '> <PUBCHEM_COMPOUND_CID>', cid, '', '$$$$', ''].join('\n');
    return { cid, sourceUrl: 'https://pubchem.ncbi.nlm.nih.gov/compound/' + cid,
      retrievalUrl: 'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/' + cid + '/SDF?record_type=' + dimension + 'd',
      retrievedAt: '2026-12-20T00:00:00Z', rights: 'Authored synthetic fixture; no provider retrieval.',
      representation: 'PubChem SDF text returned by maintained client', dimension,
      identityCheck: 'Embedded CID matches the requested CID.', sdf, sha256: await crypto.subtle.digest('SHA-256', new TextEncoder().encode(sdf))
        .then(bytes => Array.from(new Uint8Array(bytes), byte => byte.toString(16).padStart(2,'0')).join('')) };
  };
  const capture = { schemaVersion: 2, cids: ['11','12','13','14'], records: [
    await record('11',3,1), await record('12',2,1),
    { cid:'13', unavailable:{ code:'NOT_FOUND', message:'Authored fixture; no provider request.' } },
    await record('14',3,2)
  ] };
  const study = new ChainAController();
  check(await study.run(capture), 'ACQUIRED_STUDY'); study.select('11');
  const container = document.createElement('div'); document.body.append(container);
  const view = mountChainCampaign(container, { prefix:'fixture-cache-acquired-', getAcquiredStudy:() => study.campaignSnapshot() });
  const p = panel(container.firstElementChild), settlements = [];
  let cancelObserved = false, cancelAvailable = true;
  const observer = new MutationObserver(() => {
    const match = /^Settled (\d+)\/(\d+) executable · (\d+) requested · (\w+) · ([\w-]+) · ([\w-]+)$/.exec(status(p));
    if (match && settlements.at(-1)?.settled !== Number(match[1])) settlements.push({
      settled:Number(match[1]), executable:Number(match[2]), requested:Number(match[3]), id:match[4],
      disposition:match[5], status:match[6] });
    if (!cancelObserved && match?.[4] === 'cid11' && match[5] === 'executed' && match[6] === 'succeeded') {
      const button = p('cancel');
      if (button.disabled) cancelAvailable = false;
      else { cancelObserved = true; button.click(); }
    }
  });
  let importedView, importedContainer;
  try {
    selectCache(p, true);
    observer.observe(p('status'), { childList:true, characterData:true, subtree:true });
    phase = 'ACQUIRED_CACHE_INITIAL';
    p('run-acquired').click();
    await waitForRetained(p);
    observer.disconnect();
    phase = 'ACQUIRED_CACHE_PARTIAL';
    check(cancelObserved && cancelAvailable && acquiredDenominator(p).requested === 4, 'ACQUIRED_CANCEL');
    const partial = await exported(p), partialCache = cache(p);
    check(JSON.stringify(partial.evidence.acquiredCoverage.map(row=>row.status)) ===
      JSON.stringify(['succeeded','ineligible','unavailable','skipped']) &&
      partial.evidence.rows[0].status === 'succeeded' && partial.evidence.rows[1].status === 'skipped' &&
      partialCache.entries === 2 && partialCache.computations === 2, 'ACQUIRED_PARTIAL_CACHE');
    p('cache-clear').click(); const cleared = cache(p);
    check(cleared.entries === 0 && cleared.bytes === 0 && acquiredDenominator(p).executable === 2, 'ACQUIRED_CLEAR');
    phase = 'ACQUIRED_CACHE_RESUME';
    p('resume').click(); await waitForRetained(p);
    const resumed = await exported(p), resumedCache = cache(p);
    check(JSON.stringify(resumed.evidence.acquiredCoverage.map(row=>row.status)) ===
      JSON.stringify(['succeeded','ineligible','unavailable','succeeded']) &&
      same(resumed.evidence.rows[0], partial.evidence.rows[0]) && resumedCache.entries === 2 &&
      resumedCache.computations === cleared.computations + 2, 'ACQUIRED_RESUME_CACHE');
    phase = 'ACQUIRED_CACHE_REUSE';
    p('run-acquired').click(); await waitForRetained(p);
    phase = 'ACQUIRED_REPEAT_EXPORT';
    const repeated = await exported(p);
    phase = 'ACQUIRED_REPEAT_COUNTS';
    const repeatedCache = cache(p);
    check(repeated.evidence.evidenceSHA256 === resumed.evidence.evidenceSHA256, 'REPEAT_IDENTITY');
    check(repeatedCache.entries === 4, 'REPEAT_ENTRIES');
    check(repeatedCache.hits === resumedCache.hits + 2, 'REPEAT_HITS');
    check(repeatedCache.computations === resumedCache.computations + 2, 'REPEAT_COMPUTATIONS');
    check(acquiredDenominator(p).requested === 4, 'ACQUIRED_REUSE');
    phase = 'ACQUIRED_REPEAT_CLEAR';
    p('cache-clear').click(); const finalClear = cache(p);
    check(finalClear.entries === 0 && finalClear.bytes === 0, 'REPEAT_CLEAR');
    check(acquiredDenominator(p).requested === 4, 'ACQUIRED_DENOMINATOR');
    phase = 'ACQUIRED_REPEAT_REEXPORT';
    const retained = await exported(p);
    check(retained.evidence.evidenceSHA256 === repeated.evidence.evidenceSHA256, 'ACQUIRED_CLEAR_RETAINS');
    phase = 'ACQUIRED_CACHE_IMPORT';
    importedContainer = document.createElement('div'); document.body.append(importedContainer);
    importedView = mountChainCampaign(importedContainer, { prefix:'fixture-cache-acquired-import-' });
    const imported = panel(importedContainer.firstElementChild);
    imported('project').value = repeated.text; imported('reopen').click();
    await wait(() => status(imported).startsWith('Imported evidence checked') || status(imported).startsWith('Project rejected:'));
    check(status(imported).startsWith('Imported evidence checked') && imported('resume').disabled &&
      imported('coverage').textContent.startsWith('Imported, untrusted'), 'ACQUIRED_IMPORT_INERT');
    selectCache(imported, true); const importedCache = cache(imported);
    check(importedCache.entries === 0 && importedCache.hits === 0 && importedCache.computations === 0,
      'ACQUIRED_IMPORT_NO_SEED');
    phase = 'ACQUIRED_CACHE_TIMING';
    const timing = await measureAcquired(p, repeated.evidence);
    return { timing, denominator:{requested:4,executable:2}, partialStatuses:partial.evidence.acquiredCoverage.map(row=>row.status),
      finalStatuses:repeated.evidence.acquiredCoverage.map(row=>row.status),
      partial:{entries:partialCache.entries,computations:partialCache.computations},
      cleared:{entries:cleared.entries,bytes:cleared.bytes},
      resumed:{entries:resumedCache.entries,computations:resumedCache.computations},
      repeated:{entries:repeatedCache.entries,hits:repeatedCache.hits,computations:repeatedCache.computations},
      finalClear:{entries:finalClear.entries,bytes:finalClear.bytes},
      imported:{entries:importedCache.entries,hits:importedCache.hits,computations:importedCache.computations,resumeDisabled:imported('resume').disabled},
      retainedRow:same(resumed.evidence.rows[0], partial.evidence.rows[0]), cancelObserved,
      unavailableAndIneligibleNotCached:partialCache.entries === 2 && partialCache.computations === 2 &&
        partial.evidence.acquiredCoverage[1].status === 'ineligible' && partial.evidence.acquiredCoverage[2].status === 'unavailable' };
  } finally { observer.disconnect(); view.dispose(); importedView?.dispose(); container.remove(); importedContainer?.remove(); }
}
const realFetch = fetch.bind(globalThis);
let external = 0;
globalThis.fetch = (url, init) => {
  const target = new URL(typeof url === 'string' ? url : url.url, location.href);
  if (target.origin !== location.origin) { external++; throw Error('EXTERNAL'); }
  return realFetch(url, init);
};
let report, phase = 'IMPORT';
try {
  await import('/apps/web/owned-workbench/entry.mjs');
  await wait(() => document.getElementById('chain-f-panel').querySelector('[data-part="status"]').textContent === 'Source studies loaded.');
  const owned = panel(document.getElementById('chain-campaign-panel'));
  const standaloneRoot = document.createElement('div'); standaloneRoot.id = 'chain-campaign-root';
  document.body.append(standaloneRoot);
  await import('/apps/web/chain-campaign/entry.mjs');
  const standalone = panel(standaloneRoot);
  phase = 'DEFAULT';
  check(!owned('cache-enabled').checked && !standalone('cache-enabled').checked &&
    owned('cache-status').textContent === 'Cache not selected.' &&
    standalone('cache-status').textContent === 'Cache not selected.' &&
    owned('cache-clear').disabled && standalone('cache-clear').disabled, 'DEFAULT_OFF');
  await run(owned);
  const baseline = await exported(owned);
  const baselineDenominator = checkDenominator(owned);
  check(same(baseline.evidence.rows.map(r => r.status), ['succeeded','duplicate','succeeded','validation-failed','operator-failed']) &&
    owned('cache-status').textContent === 'Cache not selected.', 'DEFAULT_EVIDENCE');
  phase = 'REUSE';
  selectCache(owned, true); await run(owned);
  const first = await exported(owned), firstDenominator = checkDenominator(owned), before = cache(owned);
  check(first.evidence.evidenceSHA256 === baseline.evidence.evidenceSHA256 && before.entries === 4 && before.hits === 0, 'FIRST');
  await run(owned);
  const repeated = await exported(owned), repeatedDenominator = checkDenominator(owned), after = cache(owned);
  check(repeated.evidence.evidenceSHA256 === first.evidence.evidenceSHA256 &&
    after.hits === before.hits + 4 && after.entries === 4 &&
    standalone('cache-status').textContent === 'Cache not selected.', 'REUSE');
  phase = 'CANCEL';
  let cancelObserved = false, cancelAvailable = true;
  const cancelObserver = new MutationObserver(() => {
    const match = /^Settled (\d+)\/(\d+) executable · (\d+) requested · (\w+) · ([\w-]+) · ([\w-]+)$/.exec(status(owned));
    if (!cancelObserved && match?.[4] === 'triangle' && match[5] === 'executed' && match[6] === 'succeeded') {
      const button = owned('cancel');
      if (button.disabled) cancelAvailable = false;
      else { cancelObserved = true; button.click(); }
    }
  });
  cancelObserver.observe(owned('status'), { childList: true, characterData: true, subtree: true });
  owned('run').click();
  await waitForRetained(owned);
  cancelObserver.disconnect();
  check(cancelObserved && cancelAvailable, 'CANCEL_WINDOW');
  const partial = await exported(owned);
  const partialDenominator = checkDenominator(owned);
  check(partial.evidence.rows[0].status === 'succeeded' && partial.evidence.rows[2].status === 'skipped' &&
    !owned('resume').disabled, 'PARTIAL');
  owned('cache-clear').click(); const cleared = cache(owned);
  checkDenominator(owned);
  check(cleared.entries === 0 && cleared.bytes === 0, 'CLEAR');
  selectCache(owned, false); owned('resume').click();
  await wait(() => status(owned).startsWith('Campaign retained.') || status(owned).startsWith('Operation rejected:'));
  check(status(owned).startsWith('Campaign retained.') && owned('resume').disabled, 'RESUME');
  const resumed = await exported(owned), resumedDenominator = checkDenominator(owned), resumedCache = cache(owned);
  check(same(resumed.evidence.rows[0], partial.evidence.rows[0]) && resumed.evidence.rows[2].status === 'succeeded' &&
    resumedCache.entries === 2 && resumedCache.computations > cleared.computations, 'OWNER_RESUME');
  phase = 'FRESH_AFTER_RESUME';
  selectCache(owned, true); await run(owned);
  const fresh = await exported(owned), freshDenominator = checkDenominator(owned), freshCache = cache(owned);
  check(fresh.evidence.evidenceSHA256 === baseline.evidence.evidenceSHA256 &&
    same(fresh.evidence.rows.map(r => r.status), ['succeeded','duplicate','succeeded','validation-failed','operator-failed']) &&
    freshCache.entries === 4 && freshCache.hits === resumedCache.hits + 2 &&
    freshCache.computations > resumedCache.computations, 'FRESH_CACHE_RUN');
  phase = 'IMPORT_INERT';
  standalone('project').value = partial.text; standalone('reopen').click();
  await wait(() => status(standalone).startsWith('Imported evidence checked') || status(standalone).startsWith('Project rejected:'));
  check(status(standalone).startsWith('Imported evidence checked') && standalone('resume').disabled &&
    standalone('cache-status').textContent === 'Cache not selected.', 'IMPORT_DENIED');
  selectCache(standalone, true);
  const empty = cache(standalone);
  check(empty.entries === 0 && empty.hits === 0 && empty.computations === 0, 'IMPORT_NO_SEED');
  phase = 'INDEPENDENT';
  await run(standalone); const other = await exported(standalone), otherDenominator = checkDenominator(standalone), otherCache = cache(standalone);
  check(other.evidence.evidenceSHA256 === baseline.evidence.evidenceSHA256 && otherCache.entries === 4 &&
    otherCache.hits === 0 && same(cache(owned), freshCache), 'INDEPENDENT');
  standalone('cache-clear').click();
  check(cache(standalone).entries === 0 && same(cache(owned), freshCache) && external === 0, 'CLEAR_INDEPENDENT');
  const acquiredCache = await acquiredCacheCase();
  report = {ok:true, defaultOff:true, explicitEnable:true, baselineSHA256:baseline.evidence.evidenceSHA256,
    repeatedSHA256:repeated.evidence.evidenceSHA256, freshSHA256:fresh.evidence.evidenceSHA256,
    denominators:{baseline:baselineDenominator,first:firstDenominator,repeated:repeatedDenominator,
      partial:partialDenominator,resumed:resumedDenominator,fresh:freshDenominator,independent:otherDenominator},
    before, after, cleared, resumedCache, freshCache, otherCache,
    partial:partial.evidence.rows.map(r=>r.status), resumed:resumed.evidence.rows.map(r=>r.status),
    retainedPrior:true, importedResume:false, importSeed:false, independentMounts:true, externalRequests:external,
    acquiredCache};
} catch { report = {ok:false, phase, code:'FIXTURE_FAILURE', failedCheck}; }
await realFetch('/__campaign_cache_result', {method:'POST', headers:{'Content-Type':'application/json',
  'X-Fixture-Nonce':new URL(location.href).searchParams.get('nonce')}, body:JSON.stringify(report)});
