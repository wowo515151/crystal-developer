import { canonical } from '/packages/imports/src/json.js';
import { sha256Text } from '/packages/chains/src/sha256.js';
import { exportSyntheticCeramicProject, reopenSyntheticCeramicProject } from '/packages/chains/src/chain-ceramic.js';
import { mountSyntheticCeramic } from '/apps/web/chain-ceramic/view.mjs';

const check = (condition, code) => { if (!condition) throw Error(code); };
const part = (root, name) => root.querySelector('[data-part="' + name + '"]');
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
  for (const name of ['reference','unrelaxed-volume','shear-context-mismatch','invalid-unit']) {
    phase = name; part(root, 'fixture').value = name;
    await click(root, 'run', 'Synthetic handoff retained.');
    const source = JSON.parse(part(root, 'source').textContent), values = JSON.parse(part(root, 'outcome').textContent);
    const binding = JSON.parse(part(root, 'binding').textContent), bundle = source.bundle;
    check(bundle.fixture === name && bundle.phase.id === bundle.specimen.phaseId &&
      bundle.bulk.context.subject.id === bundle.specimen.id && bundle.bulk.context.form === bundle.specimen.form &&
      bundle.bulk.provenance.origin === 'synthetic-fixture' && bundle.bulk.uncertainty.kind === 'unknown' &&
      binding.results[0].receipt.method === 'equilibrium-density-from-per-atom-mass-volume-v1' &&
      binding.results[1].status === (name === 'invalid-unit' ? 'failed' : 'succeeded'), 'SOURCE_METHOD');
    const density = values[0].values.density, elastic = values[1].values;
    const close = (a, b) => Math.abs(a / b - 1) <= 1e-12;
    if (name === 'reference') check(density.status === 'known' && close(density.value, 5000) &&
      close(elastic.youngModulus.value, 150e9) && close(elastic.specificStiffness.value, 30e6) &&
      values[1].qualifications.strength === false, 'REFERENCE');
    if (name === 'unrelaxed-volume') check(density.status === 'unknown' &&
      density.reasons.includes('EXPLICIT_EQUILIBRIUM_VOLUME_REQUIRED') && elastic.youngModulus.status === 'known' &&
      elastic.specificStiffness.status === 'unknown', 'UNRELAXED');
    if (name === 'shear-context-mismatch') check(density.status === 'known' && elastic.youngModulus.status === 'unknown' &&
      elastic.youngModulus.reasons.includes('DECLARED_CONTEXT_MISMATCH'), 'SHEAR');
    if (name === 'invalid-unit') check(values[1].code === 'UNSUPPORTED_CAPABILITY', 'INVALID_UNIT');
    part(root, 'project').value = ''; part(root, 'export').click();
    await wait(() => status(root) === 'Project JSON ready to copy.');
    const text = part(root, 'project').value, doc = JSON.parse(text).revisions.at(-1).document;
    const result = doc.authoredRecords[0].result;
    check(canonical(result.inputs.bundle) === canonical(bundle) && await sha256Text(canonical(result.inputs)) === source.inputsSHA256 &&
      await sha256Text(canonical(result.definition)) === binding.definitionSHA256 &&
      canonical(result.results.map(n => n.artifact?.sha256 ?? null)) === canonical(binding.results.map(n => n.outputSHA256)), 'EXPORT_BINDING');
    const imported = await reopenSyntheticCeramicProject(text);
    check(imported.trust === 'integrity-checked-untrusted' && await rejected(() => exportSyntheticCeramicProject(imported.result)), 'NO_NATIVE_AUTHORITY');
    await click(root, 'reopen', 'Imported evidence inspected.');
    check(part(root, 'identity').textContent.startsWith('Imported, integrity checked only'), 'IMPORT_TRUST');
    part(root, 'project').value = ''; part(root, 'export').click();
    await wait(() => status(root) === 'Project JSON ready to copy.');
    check(part(root, 'project').value === text, 'EXACT_REEXPORT');
    rows.push({ fixture: name, sourceSHA256: await sha256Text(canonical(bundle)), inputsSHA256: source.inputsSHA256,
      definitionSHA256: binding.definitionSHA256, outputs: binding.results.map(n => n.outputSHA256),
      statuses: binding.results.map(n => n.status), projectSHA256: await sha256Text(text) });
  }
  const original = JSON.parse(part(root, 'project').value), rev = original.revisions.at(-1), record = rev.document.authoredRecords[0];
  record.result.results[0].receipt.scientificAdmission = true; record.result.outputs[0].receipt.scientificAdmission = true;
  const { sha256: _old, ...body } = record; record.sha256 = await sha256Text(canonical(body));
  rev.hash = await sha256Text(JSON.stringify(rev.document));
  check(await rejected(() => reopenSyntheticCeramicProject(JSON.stringify(original))), 'RESEALED_TAMPER');
  part(root, 'project').value = JSON.stringify(original); part(root, 'reopen').click();
  await wait(() => status(root).startsWith('Operation rejected:'));
  check(part(root, 'identity').textContent.includes('invalid-unit'), 'PRIOR_RETAINED');
  part(root, 'fixture').value = 'phase-mismatch'; part(root, 'run').click();
  await wait(() => status(root).startsWith('Operation rejected:'));
  check(status(root).includes('PHASE_MISMATCH') && part(root, 'identity').textContent.includes('invalid-unit'), 'PHASE_RETAINED');
  rows.push({ fixture: 'phase-mismatch', rejected: true, priorRetained: true });
  part(root, 'fixture').value = ''; part(root, 'run').click();
  check(status(root) === 'Choose a declared synthetic fixture.', 'UNKNOWN_CASE');
  return rows;
}
async function isolation() {
  const a = document.createElement('div'), b = document.createElement('div'); document.body.append(a,b);
  const first = mountSyntheticCeramic(a, { prefix: 'fixture-a-' }), second = mountSyntheticCeramic(b, { prefix: 'fixture-b-' });
  const old = a.firstElementChild; part(a, 'run').click(); first.dispose();
  const replacement = mountSyntheticCeramic(a, { prefix: 'fixture-new-' });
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
    const rows = await cases(document.getElementById('chain-ceramic-panel'));
    check(fetchCount === before, 'INERT_NETWORK');
    sessionStorage.setItem('synthetic-ceramic-fixture', JSON.stringify(rows));
    location.href = '/apps/web/chain-ceramic/index.html?nonce=' + encodeURIComponent(nonce);
  } else {
    phase = 'STANDALONE'; await wait(() => status(document.getElementById('chain-ceramic-root')) === 'Ready for a declared synthetic fixture.');
    const embedded = JSON.parse(sessionStorage.getItem('synthetic-ceramic-fixture'));
    sessionStorage.removeItem('synthetic-ceramic-fixture');
    const before = fetchCount, rows = await cases(document.getElementById('chain-ceramic-root'));
    check(fetchCount === before && embedded?.length === 5 && rows.length === 5, 'STANDALONE_NETWORK');
    for (const [i, row] of rows.entries()) {
      const { projectSHA256: _a, ...actual } = row, { projectSHA256: _b, ...expected } = embedded[i];
      check(canonical(actual) === canonical(expected), 'CROSS_VIEW_BINDING');
    }
    report = { ok: true, embedded, standalone: rows, isolated: true, disposalObservationMs: 250,
      inertNetworkRequests: 0, resealedTamperRejected: true, importedNativeAuthorityDenied: true };
  }
} catch (error) { report = { ok: false, phase, code: String(error.message).slice(0, 96) }; }
if (report) await realFetch('/__synthetic_ceramic_result', { method: 'POST', headers: { 'Content-Type': 'application/json',
  'X-Fixture-Nonce': nonce }, body: JSON.stringify(report) });
