const check = (v, code) => { if (!v) throw Error(code); };
const wait = async (test, code) => {
  const end = performance.now() + 45000;
  while (!test()) { check(performance.now() < end, code); await new Promise(r => setTimeout(r, 25)); }
};
const realFetch = fetch.bind(globalThis), seen = new Set();
const cids = ['180','5234','5988'];
const allowed = new Set(cids.flatMap(cid => ['3d','2d'].map(d =>
  `https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/${cid}/SDF?record_type=${d}`)));
globalThis.fetch = (url, init = {}) => {
  const address = typeof url === 'string' ? url : url.url, parsed = new URL(address, location.href);
  if (parsed.origin === location.origin) return realFetch(url, init);
  check(allowed.has(address) && !seen.has(address) && seen.size < 6, 'PROVIDER_SCOPE');
  seen.add(address); return realFetch(url, { ...init, redirect: 'error', credentials: 'omit' });
};
const el = id => document.getElementById(id);
const part = (root, name) => root.querySelector(`[data-part="${name}"]`);
const digest = async text => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))),
  b => b.toString(16).padStart(2, '0')).join('');
let blob, report;
const createURL = URL.createObjectURL.bind(URL);
URL.createObjectURL = value => { blob = value; return createURL(value); };
document.addEventListener('click', event => {
  if (event.target instanceof HTMLAnchorElement && event.target.hasAttribute('download')) event.preventDefault();
}, true);
try {
  const { chainAView } = await import('/apps/web/owned-workbench/entry.mjs');
  const frame = document.createElement('iframe'); frame.src = '/standalone-test.html'; document.body.append(frame);
  await wait(() => typeof frame.contentWindow?.retainedChainACohort === 'function', 'FRAME');
  const doc = frame.contentDocument, standalone = doc.getElementById('chain-a-root');
  const wb = el('chain-a-panel');
  doc.getElementById('acquire-cids').value = cids.join(','); doc.getElementById('acquire').click();
  await wait(() => doc.getElementById('acquire-status').textContent.startsWith('Retained 3 '), 'ACQUIRE');
  const capture = frame.contentWindow.retainedChainACohort();
  check(capture.records.map(r => r.cid).join(',') === cids.join(',') && seen.size >= 3, 'CAPTURE');
  chainAView.setCapture(capture);
  part(standalone, 'run').click(); part(wb, 'run').click();
  await wait(() => [standalone, wb].every(root => part(root, 'status').textContent.startsWith('Completed ')), 'RUN');
  for (const root of [standalone, wb]) {
    for (const cid of cids) {
      const selection = part(root, 'selection'); check([...selection.options].some(o => o.value === cid), 'DENOMINATOR');
      selection.value = cid; selection.dispatchEvent(new Event('change'));
      check(selection.value === cid && part(root, 'identity').textContent.length, 'SELECTION');
    }
    part(root, 'selection').value = '180'; part(root, 'selection').dispatchEvent(new Event('change'));
  }
  const identity = part(standalone, 'identity').textContent;
  check(identity === part(wb, 'identity').textContent && part(standalone, 'source').textContent === part(wb, 'source').textContent &&
    identity.startsWith('Native result SHA-256 '), 'IDENTITY');
  part(standalone, 'export').click(); part(wb, 'export').click();
  await wait(() => typeof blob?.text === 'function' && part(wb, 'package').value.length > 0, 'EXPORT');
  const standaloneText = await blob.text(), wbText = part(wb, 'package').value;
  const studyOf = text => JSON.parse(JSON.parse(text).entries.find(e => e.id === 'project').data).revisions.at(-1).document.authoredRecords[0].study;
  const a = studyOf(standaloneText), b = studyOf(wbText);
  check(JSON.stringify(a.capture) === JSON.stringify(capture) && JSON.stringify(b.capture) === JSON.stringify(capture) &&
    a.captureSHA256 === b.captureSHA256 && a.selection.artifactSHA256 === b.selection.artifactSHA256 &&
    a.selection.cid === '180' && b.selection.cid === '180' && a.counts.requested === 3 && b.counts.requested === 3 &&
    a.counts.scientificallyQualified === 0 && b.counts.scientificallyQualified === 0 &&
    JSON.stringify(a.rows.map(r => r.status)) === JSON.stringify(b.rows.map(r => r.status)) &&
    identity.includes(a.selection.artifactSHA256), 'BINDING');
  const transfer = new DataTransfer(); transfer.items.add(new File([blob], 'retained.json', { type: 'application/json' }));
  part(standalone, 'package-file').files = transfer.files;
  part(standalone, 'package-file').dispatchEvent(new Event('change')); part(standalone, 'reopen').click(); part(wb, 'reopen').click();
  await wait(() => [standalone, wb].every(root => part(root, 'status').textContent.startsWith('Package integrity checked.')), 'REOPEN');
  check([standalone, wb].every(root => part(root, 'identity').textContent.startsWith('Imported result') &&
    part(root, 'run').disabled && part(root, 'selection').value === '180'), 'INERT');
  report = { ok: true, phase: 'COMPLETE', requested: 3, selected: '180', captureSHA256: a.captureSHA256,
    sourceSHA256: a.capture.records[0].sha256, artifactSHA256: a.selection.artifactSHA256,
    standalonePackageSHA256: await digest(standaloneText), workbenchPackageSHA256: await digest(wbText),
    statuses: a.rows.map(r => r.status), counts: a.counts, importedInert: true };
} catch (error) {
  const codes = ['FRAME','ACQUIRE','CAPTURE','RUN','DENOMINATOR','SELECTION','IDENTITY','EXPORT','BINDING','REOPEN','INERT','PROVIDER_SCOPE'];
  report = { ok: false, phase: codes.includes(error?.message) ? error.message : 'UNCLASSIFIED' };
} finally { globalThis.fetch = realFetch; URL.createObjectURL = createURL; }
await realFetch('/__chain_a_same_capture', { method: 'POST', headers: {
  'Content-Type': 'application/json', 'X-Fixture-Nonce': new URL(location.href).searchParams.get('nonce')
}, body: JSON.stringify(report) });
