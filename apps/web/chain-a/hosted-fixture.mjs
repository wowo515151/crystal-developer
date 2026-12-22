import '/apps/web/chain-a/entry.mjs';

const el = id => document.getElementById(id);
const check = (condition, code) => { if (!condition) throw Error(code); };
const wait = async predicate => {
  const deadline = performance.now() + 15000;
  while (!predicate()) {
    if (performance.now() >= deadline) throw Error('DOM_TIMEOUT');
    await new Promise(resolve => setTimeout(resolve, 25));
  }
};
const same = (a, b) => {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && same(a[key], b[key]));
};
const digest = async text => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))),
  byte => byte.toString(16).padStart(2, '0')).join('');
const status = () => el('status').textContent;
const cells = id => Array.from(el(id).children, row => Array.from(row.children, cell => cell.textContent));
const steps = () => Array.from(el('steps').children, row => ({
  title: row.firstElementChild.textContent, detail: JSON.parse(row.lastElementChild.textContent)
}));

// Keep the actual exported Blob in memory and suppress the anchor's download.
// Reopen uses a browser File and DataTransfer without a chooser or external transfer.
let exported;
const createURL = URL.createObjectURL.bind(URL);
URL.createObjectURL = blob => { exported = blob; return createURL(blob); };
document.addEventListener('click', event => {
  if (event.target instanceof HTMLAnchorElement && event.target.hasAttribute('download')) event.preventDefault();
}, true);
async function save() {
  exported = null;
  el('export').click();
  await wait(() => status() === 'Package file prepared from the retained study and selection.' || status().startsWith('Package rejected:'));
  check(exported instanceof Blob, 'EXPORT_BLOB');
  return exported;
}
function unpack(text) {
  const entries = JSON.parse(text).entries;
  const doc = JSON.parse(entries.find(entry => entry.id === 'project').data).revisions.at(-1).document;
  return { entries, doc, study: doc.authoredRecords[0].study };
}
async function run() {
  const capture = await (await fetch('/retained-cohort.json')).json();
  await wait(() => status() === '3 retained outcomes ready.' || status().includes('unavailable'));
  check(status() === '3 retained outcomes ready.' && !el('run').disabled, 'LOAD');
  const progress = el('progress');
  const observer = new MutationObserver(() => {
    if (progress.children.length === 1 && !el('cancel').disabled) el('cancel').click();
  });
  observer.observe(progress, { childList: true });
  el('run').click();
  await wait(() => status().startsWith('Completed '));
  observer.disconnect();
  check(same(Array.from(progress.children, n => n.textContent),
    ['CID 11 · succeeded','CID 12 · cancelled','CID 13 · cancelled']), 'PARTIAL_PROGRESS');
  const partial = await save(), partialStudy = unpack(await partial.text()).study;
  check(same(partialStudy.rows.map(r => r.status), ['succeeded','cancelled','cancelled'])
    && partialStudy.counts.completed === 1 && partialStudy.counts.cancelled === 2, 'PARTIAL_EXPORT');
  el('run').click();
  await wait(() => status().startsWith('Completed ') || status().includes('Error'));
  check(status() === 'Completed 1 of 3 requested records. Scientific qualification: 0.', 'COUNTS');
  const options = Array.from(el('selection').options, option => option.textContent);
  check(same(options, ['CID 11 · succeeded','CID 12 · rejected','CID 13 · unavailable']), 'DENOMINATOR');
  const mapping = cells('sites'), nativeSteps = steps(), metrics = cells('metrics');
  check(el('source').textContent.includes(capture.records[0].sha256) &&
    el('identity').textContent.startsWith('Native result SHA-256 ') &&
    same(mapping.map(row => row.slice(0,3)), [['0','0','C1'],['1','1','C2'],['2','2','C3']]) &&
    nativeSteps.length === 2 && nativeSteps.every(step => step.title.endsWith(' · succeeded') && step.detail.receipt) &&
    metrics.length > 0, 'INSPECTION');
  const nativeIdentity = el('identity').textContent;
  for (const [cid, reason] of [['12','3D'],['13','not-found']]) {
    el('selection').value = cid; el('selection').dispatchEvent(new Event('change', { bubbles: true }));
    check(el('identity').textContent.includes(reason) && cells('metrics').length === 0 &&
      cells('sites').length === 0 && steps().length === 0, 'REJECTED_SELECTION');
  }
  el('selection').value = '11'; el('selection').dispatchEvent(new Event('change', { bubbles: true }));
  check(el('identity').textContent === nativeIdentity, 'SELECTION_RESTORE');
  const blob = await save(), text = await blob.text(), original = unpack(text);
  const { study, doc, entries } = original, row = study.rows[0], result = row.result;
  check(same(study.capture, capture) && same(study.selection, doc.input.inputs.selection) &&
    study.selection.cid === '11' && nativeIdentity.includes(study.selection.artifactSHA256) &&
    same(JSON.parse(doc.source.source), capture) && same(result.inputs.geometry, row.geometry) &&
    same(result.results[0].artifact.value.coordinatesAngstrom, row.geometry.coordinatesAngstrom) &&
    same(result.results[0].artifact.value.siteLabels, row.geometry.siteLabels) &&
    result.outputs[0].artifact.sha256 === study.selection.artifactSHA256 &&
    same(entries.find(entry => entry.id === 'inputs').data.selection, study.selection) &&
    same(study.rows.map(item => item.status), ['succeeded','rejected','unavailable']) &&
    study.counts.requested === 3 && study.counts.scientificallyQualified === 0, 'EXPORT_BINDING');
  const transfer = new DataTransfer();
  transfer.items.add(new File([blob], 'synthetic-package.json', { type: 'application/json' }));
  el('package-file').files = transfer.files;
  el('package-file').dispatchEvent(new Event('change', { bubbles: true }));
  check(!el('reopen').disabled, 'FILE_CONTROL');
  el('reopen').click();
  await wait(() => status() === 'Package integrity checked. Imported evidence remains unverified.' || status().startsWith('Package rejected:'));
  check(status() === 'Package integrity checked. Imported evidence remains unverified.' &&
    el('identity').textContent.startsWith('Imported result, integrity checked only') &&
    same(cells('sites'), mapping) && same(steps(), nativeSteps), 'REOPEN');
  const partialTransfer = new DataTransfer();
  partialTransfer.items.add(new File([partial], 'partial.json', { type: 'application/json' }));
  el('package-file').files = partialTransfer.files;
  el('package-file').dispatchEvent(new Event('change', { bubbles: true }));
  el('reopen').click();
  await wait(() => status() === 'Package integrity checked. Imported evidence remains unverified.' && el('selection').options[1]?.textContent === 'CID 12 · cancelled');
  const partialReexport = unpack(await (await save()).text());
  check(same(partialReexport.study, partialStudy), 'PARTIAL_REEXPORT');
  el('package-file').files = transfer.files;
  el('package-file').dispatchEvent(new Event('change', { bubbles: true }));
  el('reopen').click();
  await wait(() => status() === 'Package integrity checked. Imported evidence remains unverified.' && el('selection').options[1]?.textContent === 'CID 12 · rejected');
  const reexport = unpack(await (await save()).text());
  check(same(reexport.study, study) && same(reexport.doc.source, doc.source) &&
    same(reexport.doc.input, doc.input) && same(reexport.entries.find(e => e.id === 'events').data,
      entries.find(e => e.id === 'events').data), 'REEXPORT_BINDING');
  return { ok: true, partialCancellationReopened: true, options, mapping, sourceSHA256: capture.records[0].sha256,
    captureSHA256: study.captureSHA256, artifactSHA256: study.selection.artifactSHA256,
    projectSHA256: await digest(text), counts: study.counts, steps: nativeSteps.map(step => step.title),
    importedUntrusted: true, reexportBindingsEqual: true };
}
let report;
try { report = await run(); } catch (error) { report = { ok: false, code: String(error.message).slice(0, 64) }; }
await fetch('/__chain_a_fixture_result', { method: 'POST', headers: { 'Content-Type': 'application/json',
  'X-Fixture-Nonce': new URL(location.href).searchParams.get('nonce') }, body: JSON.stringify(report) });
