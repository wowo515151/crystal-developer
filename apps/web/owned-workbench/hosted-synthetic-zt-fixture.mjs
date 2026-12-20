import { canonical } from '/packages/imports/src/json.js';
import { sha256Text } from '/packages/chains/src/sha256.js';
import { exportSyntheticZTProject, reopenSyntheticZTProject } from '/packages/chains/src/chain-zt.js';
import { mountSyntheticZT } from '/apps/web/chain-zt/view.mjs';

const check = (condition, code) => { if (!condition) throw Error(code); };
const part = (root, name) => root.querySelector(`[data-part="${name}"]`);
const status = root => root && part(root, 'status')?.textContent;
const rejected = async action => { try { await action(); return false; } catch { return true; } };
let phase = 'IMPORT', fetchCount = 0;
const realFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = (...args) => { fetchCount++; return realFetch(...args); };
async function wait(predicate) {
  const deadline = performance.now() + 15000;
  while (!predicate()) {
    check(performance.now() < deadline, 'DOM_TIMEOUT');
    await new Promise(resolve => setTimeout(resolve, 25));
  }
}
async function click(root, name, expected) {
  part(root, name).click();
  await wait(() => status(root).startsWith(expected) || status(root).startsWith('Operation rejected:'));
  check(status(root).startsWith(expected), 'ACTION_REJECTED');
}
async function cases(root) {
  const rows = [];
  for (const [name, code] of [['reference',null],['thermal-boundary','OPEN_CIRCUIT_REQUIRED'],
    ['phase-mismatch','PHASE_MISMATCH'],['temperature-mismatch','CONTEXT_MISMATCH']]) {
    phase = name; part(root, 'fixture').value = name;
    await click(root, 'run', 'Synthetic handoff retained.');
    const source = JSON.parse(part(root, 'source').textContent), value = JSON.parse(part(root, 'outcome').textContent);
    const binding = JSON.parse(part(root, 'binding').textContent);
    check(source.bundle.fixture === name && source.bundle.records.length === 3 &&
      source.bundle.records.every(r => r.provenance.origin === 'synthetic_fixture' && r.uncertainty.kind === 'unknown') &&
      binding.status === 'succeeded' && binding.receipt.scientificAdmission === false &&
      binding.receipt.inputSHA256 === source.inputsSHA256 && binding.receipt.outputSHA256 === binding.outputSHA256 &&
      binding.receipt.method.id === 'derive:zt-total-open-circuit', 'SOURCE_METHOD');
    if (code) check(value.status === 'unknown' && value.reasons.some(r => r.code === code), 'UNKNOWN_REASON');
    else check(value.status === 'known' && value.record.value.kind === 'scalar' && value.record.value.value.status === 'known' &&
      Math.abs(value.record.value.value.value - 1) <= 1e-12 &&
      value.record.uncertainty.kind === 'unknown' && value.record.provenance.origin === 'synthetic_fixture', 'REFERENCE');
    part(root, 'project').value = ''; part(root, 'export').click();
    await wait(() => status(root) === 'Project JSON ready to copy.');
    const text = part(root, 'project').value, doc = JSON.parse(text).revisions.at(-1).document;
    const result = doc.authoredRecords[0].result, node = result.results[0];
    check(canonical(result.inputs.bundle) === canonical(source.bundle) &&
      await sha256Text(canonical(result.inputs)) === source.inputsSHA256 &&
      await sha256Text(canonical(result.definition)) === binding.definitionSHA256 &&
      await sha256Text(canonical(node.artifact.value)) === binding.outputSHA256 &&
      canonical(node.receipt) === canonical(binding.receipt) && canonical(node.artifact.value) === canonical(value), 'EXPORT_BINDING');
    const imported = await reopenSyntheticZTProject(text);
    check(imported.trust === 'integrity-checked-untrusted' &&
      await rejected(() => exportSyntheticZTProject(imported.result)), 'NO_NATIVE_AUTHORITY');
    await click(root, 'reopen', 'Imported evidence inspected.');
    check(part(root, 'identity').textContent.startsWith('Imported, integrity checked only'), 'IMPORT_TRUST');
    part(root, 'project').value = ''; part(root, 'export').click();
    await wait(() => status(root) === 'Project JSON ready to copy.');
    check(part(root, 'project').value === text, 'EXACT_REEXPORT');
    rows.push({ fixture: name, sourceSHA256: await sha256Text(canonical(source.bundle)), inputsSHA256: source.inputsSHA256,
      definitionSHA256: binding.definitionSHA256, outputSHA256: binding.outputSHA256, method: binding.receipt.method,
      scientificStatus: value.status, reasonCodes: value.reasons?.map(r => r.code) ?? [],
      uncertainty: value.record?.uncertainty.kind ?? 'unknown', projectSHA256: await sha256Text(text) });
  }
  const original = JSON.parse(part(root, 'project').value), rev = original.revisions.at(-1), record = rev.document.authoredRecords[0];
  record.result.results[0].receipt.scientificAdmission = true;
  record.result.outputs[0].receipt.scientificAdmission = true;
  const { sha256: _old, ...body } = record; record.sha256 = await sha256Text(canonical(body));
  rev.hash = await sha256Text(JSON.stringify(rev.document));
  check(await rejected(() => reopenSyntheticZTProject(JSON.stringify(original))), 'RESEALED_TAMPER');
  part(root, 'project').value = JSON.stringify(original); part(root, 'reopen').click();
  await wait(() => status(root).startsWith('Operation rejected:'));
  check(part(root, 'identity').textContent.includes('temperature-mismatch'), 'PRIOR_RETAINED');
  part(root, 'fixture').value = ''; part(root, 'run').click();
  check(status(root) === 'Choose a declared synthetic fixture.', 'UNKNOWN_CASE');
  return rows;
}
async function isolation() {
  const a = document.createElement('div'), b = document.createElement('div'); document.body.append(a,b);
  const first = mountSyntheticZT(a, { prefix: 'fixture-a-' }), second = mountSyntheticZT(b, { prefix: 'fixture-b-' });
  const old = a.firstElementChild; part(a, 'run').click(); first.dispose();
  const replacement = mountSyntheticZT(a, { prefix: 'fixture-new-' });
  await new Promise(resolve => setTimeout(resolve, 250));
  check(!old.isConnected && status(a) === 'Ready for a declared synthetic fixture.' &&
    status(b) === 'Ready for a declared synthetic fixture.' && part(a,'run').id !== part(b,'run').id, 'DISPOSAL');
  replacement.dispose(); second.dispose(); a.remove(); b.remove();
}
const nonce = new URL(location.href).searchParams.get('nonce');
let report;
try {
  if (location.pathname === '/index.html') {
    await wait(() => status(document.getElementById('chain-f-panel')) === 'Source studies loaded.');
    const before = fetchCount; phase = 'EMBEDDED'; await isolation();
    const rows = await cases(document.getElementById('chain-zt-panel'));
    check(fetchCount === before, 'INERT_NETWORK');
    sessionStorage.setItem('synthetic-zt-fixture', JSON.stringify(rows));
    location.href = '/apps/web/chain-zt/index.html?nonce=' + encodeURIComponent(nonce);
  } else {
    phase = 'STANDALONE'; await wait(() => status(document.getElementById('chain-zt-root')) === 'Ready for a declared synthetic fixture.');
    const embedded = JSON.parse(sessionStorage.getItem('synthetic-zt-fixture'));
    sessionStorage.removeItem('synthetic-zt-fixture');
    const before = fetchCount, rows = await cases(document.getElementById('chain-zt-root'));
    check(fetchCount === before && embedded?.length === 4 && rows.length === 4, 'STANDALONE_NETWORK');
    for (const [i, row] of rows.entries()) {
      const { projectSHA256: _a, ...actual } = row, { projectSHA256: _b, ...expected } = embedded[i];
      check(canonical(actual) === canonical(expected), 'CROSS_VIEW_BINDING');
    }
    report = { ok: true, embedded, standalone: rows, isolated: true, disposalObservationMs: 250,
      inertNetworkRequests: 0, resealedTamperRejected: true, importedNativeAuthorityDenied: true };
  }
} catch (error) { report = { ok: false, phase, code: String(error.message).slice(0, 96) }; }
if (report) await realFetch('/__synthetic_zt_result', { method: 'POST', headers: { 'Content-Type': 'application/json',
  'X-Fixture-Nonce': nonce }, body: JSON.stringify(report) });
