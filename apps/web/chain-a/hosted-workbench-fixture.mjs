// Hosted-only synthetic provider responses exercise the real lookup, handoff and views.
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
const part = (root, name) => root.querySelector(`[data-part="${name}"]`);
const status = root => part(root, 'status').textContent;
const nonce = new URL(location.href).searchParams.get('nonce');
let phase = 'INIT';
const realFetch = globalThis.fetch.bind(globalThis), calls = [];
function sdf(cid, dimension) {
  const atoms = [0,1,2].map(i => [i, i % 2, 0].map(x => x.toFixed(4).padStart(10)).join('') + ' C');
  return [cid, 'Synthetic fixture ' + dimension + 'D', '', '  3  0 V2000', ...atoms,
    'M  END', '> <PUBCHEM_COMPOUND_CID>', cid, '', '$$$$', ''].join('\n');
}
globalThis.fetch = async (url, init) => {
  const address = new URL(typeof url === 'string' ? url : url.url, location.href);
  if (address.origin === 'https://pubchem.ncbi.nlm.nih.gov') {
    const match = /^\/rest\/pug\/compound\/cid\/(11|12|13)\/SDF$/.exec(address.pathname);
    const dimension = address.searchParams.get('record_type');
    check(match && ['3d','2d'].includes(dimension), 'UNEXPECTED_PROVIDER_REQUEST');
    const cid = match[1]; calls.push([cid, dimension]);
    if (cid === '13' || (cid === '12' && dimension === '3d')) return new Response('', { status: 404 });
    return new Response(sdf(cid, dimension === '3d' ? 3 : 2), { status: 200 });
  }
  check(address.origin === location.origin, 'EXTERNAL_REQUEST');
  if (location.pathname !== '/index.html' && address.pathname === '/retained-cohort.json') {
    const capture = JSON.parse(sessionStorage.getItem('chain-a-fixture-capture'));
    check(capture, 'STANDALONE_CAPTURE'); return new Response(JSON.stringify(capture), { status: 200 });
  }
  return realFetch(url, init);
};
function unpack(text) {
  const entries = JSON.parse(text).entries;
  const doc = JSON.parse(entries.find(entry => entry.id === 'project').data).revisions.at(-1).document;
  return { doc, study: doc.authoredRecords[0].study, entries };
}
async function exported(root) {
  part(root, 'package').value = '';
  part(root, 'export').click();
  await wait(() => (status(root) === 'Portable JSON ready in the text field.' && part(root, 'package').value.length > 0) ||
    status(root).startsWith('Export rejected:'));
  check(status(root) === 'Portable JSON ready in the text field.', 'EXPORT');
  return part(root, 'package').value;
}
async function workbench() {
  phase = 'WB_IMPORT';
  await import('/apps/web/owned-workbench/entry.mjs');
  const root = document.getElementById('chain-a-panel'), byId = id => document.getElementById(id);
  check(root && part(root, 'run').disabled && byId('chain-a-use').disabled, 'INITIAL');
  async function lookup(cid) {
    byId('molecule-query').value = cid;
    byId('molecule-query').dispatchEvent(new Event('input', { bubbles: true }));
    byId('molecule-search').click();
    await wait(() => byId('molecule-result').value === cid && !byId('molecule-load').disabled);
    byId('molecule-load').click();
  }
  phase = 'WB_LOOKUP_3D'; await lookup('11');
  await wait(() => !byId('chain-a-use').disabled);
  check(byId('molecule-raw').textContent === sdf('11', 3) && part(root, 'run').disabled, 'RETAINED_LOOKUP');
  phase = 'WB_HANDOFF'; byId('chain-a-use').click();
  await wait(() => !part(root, 'run').disabled);
  check(status(root) === '1 retained outcomes ready.', 'HANDOFF');
  phase = 'WB_RUN'; part(root, 'run').click();
  await wait(() => status(root).startsWith('Completed '));
  check(status(root) === 'Completed 1 of 1 requested records. Scientific qualification: 0.', 'RUN');
  phase = 'WB_EXPORT'; const text = await exported(root), { study, doc } = unpack(text);
  check(study.capture.records[0].sdf === sdf('11', 3) && study.selection.cid === '11' &&
    study.counts.scientificallyQualified === 0 && same(doc.input.inputs.selection, study.selection) &&
    same(study.rows[0].result.inputs.geometry, study.rows[0].geometry), 'BINDING');
  const result = study.rows[0].result, binding = { capture: study.capture, selection: study.selection,
    definitionSHA256: result.definitionSHA256, inputsSHA256: result.inputsSHA256,
    artifacts: result.results.map(node => node.artifact.sha256) };
  phase = 'WB_REOPEN'; part(root, 'reopen').click();
  await wait(() => status(root) === 'Package integrity checked. Imported evidence remains unverified.' || status(root).startsWith('Package rejected:'));
  check(status(root) === 'Package integrity checked. Imported evidence remains unverified.' &&
    part(root, 'identity').textContent.startsWith('Imported result, integrity checked only'), 'REOPEN');
  phase = 'WB_REEXPORT'; check(same(unpack(await exported(root)).study, study), 'REEXPORT');
  phase = 'WB_LOOKUP_2D'; await lookup('12');
  await wait(() => !byId('chain-a-use').disabled);
  byId('chain-a-use').click();
  await wait(() => status(root).includes('not a provider-declared 3D'));
  check(part(root, 'run').disabled && byId('molecule-raw').textContent === sdf('12', 2), 'TWO_DIMENSIONAL');
  phase = 'WB_LOOKUP_MISSING'; await lookup('13');
  await wait(() => byId('status').textContent.includes('no retrievable 2D SDF record'));
  check(byId('chain-a-use').disabled && part(root, 'run').disabled, 'MISSING');
  phase = 'WB_DISPOSE'; const { mountChainA } = await import('/apps/web/chain-a/view.mjs');
  const a = document.createElement('div'), b = document.createElement('div'); document.body.append(a, b);
  const first = mountChainA(a, { prefix: 'fixture-a-' }), second = mountChainA(b, { prefix: 'fixture-b-' });
  first.setCapture(study.capture); const old = a.firstElementChild;
  part(a, 'run').click(); first.dispose();
  const replacement = mountChainA(a, { prefix: 'fixture-replacement-' });
  await new Promise(resolve => setTimeout(resolve, 250));
  check(!old.isConnected && status(a) === 'No retained capture.' && status(b) === 'No retained capture.' &&
    part(a, 'run').id !== part(b, 'run').id, 'DISPOSAL');
  replacement.dispose(); second.dispose(); a.remove(); b.remove();
  sessionStorage.setItem('chain-a-fixture-capture', JSON.stringify(study.capture));
  sessionStorage.setItem('chain-a-fixture-binding', JSON.stringify({ binding, calls, projectSHA256: await digest(text) }));
  location.href = '/apps/web/chain-a/index.html?nonce=' + encodeURIComponent(nonce);
}
async function standalone() {
  phase = 'SA_IMPORT';
  await import('/apps/web/chain-a/entry.mjs');
  const root = document.getElementById('chain-a-root');
  await wait(() => !part(root, 'run').disabled);
  phase = 'SA_RUN'; part(root, 'run').click(); await wait(() => status(root).startsWith('Completed '));
  let blob;
  const createURL = URL.createObjectURL.bind(URL);
  URL.createObjectURL = value => { blob = value; return createURL(value); };
  const prevent = event => { if (event.target instanceof HTMLAnchorElement && event.target.hasAttribute('download')) event.preventDefault(); };
  document.addEventListener('click', prevent, true);
  phase = 'SA_EXPORT'; part(root, 'export').click();
  await wait(() => status(root) === 'Package file prepared from the retained study and selection.');
  document.removeEventListener('click', prevent, true);
  check(blob instanceof Blob, 'STANDALONE_EXPORT');
  const text = await blob.text(), { study } = unpack(text), result = study.rows[0].result;
  phase = 'SA_BINDING'; const expected = JSON.parse(sessionStorage.getItem('chain-a-fixture-binding'));
  const binding = { capture: study.capture, selection: study.selection, definitionSHA256: result.definitionSHA256,
    inputsSHA256: result.inputsSHA256, artifacts: result.results.map(node => node.artifact.sha256) };
  check(same(binding, expected.binding), 'CROSS_VIEW_BINDING');
  phase = 'SA_REOPEN'; const transfer = new DataTransfer(); transfer.items.add(new File([blob], 'synthetic.json', { type: 'application/json' }));
  part(root, 'package-file').files = transfer.files; part(root, 'package-file').dispatchEvent(new Event('change'));
  part(root, 'reopen').click();
  await wait(() => status(root) === 'Package integrity checked. Imported evidence remains unverified.');
  check(part(root, 'identity').textContent.startsWith('Imported result, integrity checked only'), 'STANDALONE_REOPEN');
  phase = 'SA_COHORT'; const { mountChainA } = await import('/apps/web/chain-a/view.mjs');
  const full = await (await realFetch('/__chain_a_fixture_capture')).json();
  const host = document.createElement('div'); document.body.append(host);
  const view = mountChainA(host, { prefix: 'cohort-' }); view.setCapture(full);
  part(host, 'run').click(); await wait(() => status(host).startsWith('Completed '));
  const options = Array.from(part(host, 'selection').options, option => option.textContent);
  check(status(host) === 'Completed 1 of 3 requested records. Scientific qualification: 0.' &&
    same(options, ['CID 11 · succeeded','CID 12 · rejected','CID 13 · unavailable']), 'FULL_DENOMINATOR');
  part(host, 'selection').value = '12'; part(host, 'selection').dispatchEvent(new Event('change'));
  check(part(host, 'identity').textContent.includes('3D'), 'REJECTED');
  part(host, 'selection').value = '13'; part(host, 'selection').dispatchEvent(new Event('change'));
  check(part(host, 'identity').textContent.includes('not-found'), 'UNAVAILABLE');
  view.dispose(); host.remove();
  sessionStorage.removeItem('chain-a-fixture-capture'); sessionStorage.removeItem('chain-a-fixture-binding');
  return { ok: true, crossViewBinding: true, isolatedDisposal: true, importedUntrusted: true,
    reexportBindingsEqual: true, options, counts: study.counts, sourceSHA256: study.capture.records[0].sha256,
    captureSHA256: study.captureSHA256, artifacts: binding.artifacts, projectSHA256: await digest(text), calls: expected.calls };
}
let report;
try { report = location.pathname === '/index.html' ? await workbench() : await standalone(); }
catch (error) {
  const detail = /^[A-Z_0-9]{1,48}$/.test(error?.message) ? error.message :
    /^[A-Z_0-9]{1,48}$/.test(error?.code) ? error.code :
    error?.message === 'Unapproved native catalogue pointer' ? 'CATALOGUE_POINTER' :
    error?.name === 'SyntaxError' ? 'JSON_OR_MODULE_SYNTAX' :
    error?.name === 'TypeError' ? 'TYPE_ERROR' : 'UNCLASSIFIED';
  report = { ok: false, code: phase + '_' + detail };
}
if (report) await realFetch('/__chain_a_workbench_result', { method: 'POST', headers: { 'Content-Type': 'application/json',
  'X-Fixture-Nonce': nonce }, body: JSON.stringify(report) });
