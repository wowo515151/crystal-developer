// Real owned-workbench and standalone entry points, with declared synthetic points only.
const check = (condition, code) => { if (!condition) throw Error(code); };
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
    check(match, 'CACHE_STATUS_' + key); result[key] = Number(match[1]);
  }
  return result;
};
async function run(p) {
  p('run').click();
  await wait(() => status(p).startsWith('Campaign retained.') || status(p).startsWith('Operation rejected:'));
  check(status(p).startsWith('Campaign retained.'), 'RUN');
}
async function exported(p) {
  p('project').value = ''; p('export').click();
  await wait(() => status(p) === 'Project JSON ready to copy.' || status(p).startsWith('Export rejected:'));
  check(status(p) === 'Project JSON ready to copy.', 'EXPORT');
  const text = p('project').value;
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
  await wait(() => status(owned).startsWith('Campaign retained.'));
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
  report = {ok:true, defaultOff:true, explicitEnable:true, baselineSHA256:baseline.evidence.evidenceSHA256,
    repeatedSHA256:repeated.evidence.evidenceSHA256, freshSHA256:fresh.evidence.evidenceSHA256,
    denominators:{baseline:baselineDenominator,first:firstDenominator,repeated:repeatedDenominator,
      partial:partialDenominator,resumed:resumedDenominator,fresh:freshDenominator,independent:otherDenominator},
    before, after, cleared, resumedCache, freshCache, otherCache,
    partial:partial.evidence.rows.map(r=>r.status), resumed:resumed.evidence.rows.map(r=>r.status),
    retainedPrior:true, importedResume:false, importSeed:false, independentMounts:true, externalRequests:external};
} catch (error) { report = {ok:false, phase, code:String(error.message).slice(0,100)}; }
await realFetch('/__campaign_cache_result', {method:'POST', headers:{'Content-Type':'application/json',
  'X-Fixture-Nonce':new URL(location.href).searchParams.get('nonce')}, body:JSON.stringify(report)});
