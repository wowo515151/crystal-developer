// GitHub-hosted genuine acquisition through the standalone page. Provider bodies stay in browser memory.
const check = (condition, code) => { if (!condition) throw Error(code); };
const wait = async (predicate, code) => {
  const deadline = performance.now() + 45000;
  while (!predicate()) { check(performance.now() < deadline, code); await new Promise(r => setTimeout(r, 25)); }
};
const el = id => document.getElementById(id);
const root = () => el('chain-a-root');
const part = name => root().querySelector(`[data-part="${name}"]`);
const cids = ['180','5234','5988'];
const allowed = new Set(cids.flatMap(cid => ['3d','2d'].map(d =>
  `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/${cid}/SDF?record_type=${d}`)));
const realFetch = globalThis.fetch.bind(globalThis), seen = new Set();
globalThis.fetch = async (url, init = {}) => {
  const address = typeof url === 'string' ? url : url.url, parsed = new URL(address, location.href);
  if (parsed.origin === location.origin) return realFetch(url, init);
  check(allowed.has(address) && !seen.has(address) && seen.size < 6, 'PROVIDER_SCOPE');
  seen.add(address); return realFetch(url, { ...init, redirect: 'error', credentials: 'omit' });
};
let blob;
const createURL = URL.createObjectURL.bind(URL);
URL.createObjectURL = value => { blob = value; return createURL(value); };
document.addEventListener('click', event => {
  if (event.target instanceof HTMLAnchorElement && event.target.hasAttribute('download')) event.preventDefault();
}, true);
const digest = async text => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))),
  b => b.toString(16).padStart(2, '0')).join('');
let report;
try {
  await import('/apps/web/chain-a/entry.mjs');
  check(!el('acquire').disabled && el('acquire-cancel').disabled && part('run').disabled, 'INITIAL');
  el('acquire-cids').value = cids.join(','); el('acquire').click();
  await wait(() => el('acquire-status').textContent.startsWith('Retained ') ||
    el('acquire-status').textContent.startsWith('Acquisition rejected:'), 'ACQUIRE_TIMEOUT');
  check(el('acquire-status').textContent.startsWith('Retained 3 ') && seen.size >= 3 && !part('run').disabled, 'ACQUIRE');
  part('run').click(); await wait(() => part('status').textContent.startsWith('Completed '), 'RUN_TIMEOUT');
  const options = [...part('selection').options].map(option => option.textContent);
  check(options.length === 3 && options.every((value, i) => value.startsWith('CID ' + cids[i] + ' · ')), 'DENOMINATOR');
  for (const cid of cids) {
    part('selection').value = cid; part('selection').dispatchEvent(new Event('change'));
    check(part('selection').value === cid && part('identity').textContent.length > 0, 'SELECTION');
  }
  part('selection').value = '180'; part('selection').dispatchEvent(new Event('change'));
  const identity = part('identity').textContent, source = part('source').textContent;
  check(identity.startsWith('Native result SHA-256 ') && source.includes('PubChem SDF text returned by maintained client') &&
    part('sites').children.length >= 2 && part('steps').children.length === 2, 'INSPECTION');
  part('export').click();
  await wait(() => part('status').textContent === 'Package file prepared from the retained study and selection.', 'EXPORT_TIMEOUT');
  check(blob instanceof Blob, 'EXPORT');
  const text = await blob.text(), entries = JSON.parse(text).entries;
  const doc = JSON.parse(entries.find(entry => entry.id === 'project').data).revisions.at(-1).document;
  const study = doc.authoredRecords[0].study;
  check(study.selection.cid === '180' && study.capture.cids.join(',') === cids.join(',') &&
    study.counts.requested === 3 && study.counts.scientificallyQualified === 0 &&
    identity.includes(study.selection.artifactSHA256) && source.includes(study.capture.records[0].sha256), 'EXPORT_BINDING');
  const transfer = new DataTransfer(); transfer.items.add(new File([blob], 'retained.json', { type: 'application/json' }));
  part('package-file').files = transfer.files; part('package-file').dispatchEvent(new Event('change'));
  part('reopen').click(); await wait(() => part('status').textContent.startsWith('Package integrity checked.'), 'REOPEN_TIMEOUT');
  check(part('identity').textContent.startsWith('Imported result, integrity checked only') &&
    part('selection').value === '180' && part('run').disabled, 'INERT_REOPEN');
  report = { ok: true, phase: 'COMPLETE', requested: 3, selected: '180', counts: study.counts,
    statuses: study.rows.map(row => row.status), captureSHA256: study.captureSHA256,
    sourceSHA256: study.capture.records[0].sha256, artifactSHA256: study.selection.artifactSHA256,
    packageSHA256: await digest(text), importedInert: true };
} catch (error) {
  const codes = ['INITIAL','ACQUIRE_TIMEOUT','ACQUIRE','RUN_TIMEOUT','DENOMINATOR','SELECTION','INSPECTION',
    'EXPORT_TIMEOUT','EXPORT','EXPORT_BINDING','REOPEN_TIMEOUT','INERT_REOPEN','PROVIDER_SCOPE'];
  report = { ok: false, phase: codes.includes(error?.message) ? error.message : 'UNCLASSIFIED' };
} finally { globalThis.fetch = realFetch; URL.createObjectURL = createURL; }
await realFetch('/__chain_a_live_standalone', { method: 'POST', headers: {
  'Content-Type': 'application/json', 'X-Fixture-Nonce': new URL(location.href).searchParams.get('nonce')
}, body: JSON.stringify(report) });
