import { canonical } from '/packages/imports/src/json.js';
import { sha256Text } from '/packages/chains/src/sha256.js';
import { exportSyntheticThermalProject, reopenSyntheticThermalProject } from '/packages/chains/src/chain-thermal-screen.js';
import { mountSyntheticThermal } from '/apps/web/chain-thermal/view.mjs';
const check = (condition, code) => { if (!condition) throw Error(code); };
const part = (root, name) => root.querySelector('[data-part="' + name + '"]');
const status = root => root && part(root, 'status')?.textContent;
const rejected = async action => { try { await action(); return false; } catch { return true; } };
const hash = value => sha256Text(canonical(value));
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
  check(status(root).startsWith(expected), 'ACTION_REJECTED_' + status(root).slice(0, 60));
}
const names = ['reference','strength-required','elastic-not-thermal','wrong-form','bounds-required','missing-thermal'];
async function cases(root) {
  const rows = [];
  for (const name of names) {
    phase = name; part(root, 'fixture').value = name;
    await click(root, 'run', 'Synthetic screen retained.');
    const source = JSON.parse(part(root, 'source').textContent), bundle = source.bundle;
    const outcome = JSON.parse(part(root, 'outcome').textContent);
    const binding = JSON.parse(part(root, 'binding').textContent);
    check(bundle.fixture === name && bundle.phase.id === bundle.specimen.phaseId &&
      bundle.request.subject.id === bundle.specimen.id && bundle.request.conditions.form === bundle.specimen.form &&
      bundle.sourceSHA256 === await hash(bundle.source) && bundle.request.thermal.evidence?.provenance?.origin !== 'experimental' &&
      Object.values(outcome.qualifications).every(value => value === false) &&
      binding.status === 'succeeded' && binding.receipt.scientificAdmission === false &&
      binding.receipt.sourceSHA256 === bundle.sourceSHA256 && binding.receipt.inputSHA256 === source.inputsSHA256, 'SOURCE_METHOD');
    if (name === 'reference') check(outcome.status === 'pass' && outcome.thermal.status === 'pass' &&
      outcome.insulation.status === 'pass' && Math.abs(outcome.resistance.value - 0.05) < 1e-14 &&
      outcome.resistance.uncertainty === 'not-propagated', 'REFERENCE');
    if (name === 'strength-required') check(outcome.status === 'unknown' && outcome.thermal.status === 'pass' &&
      outcome.additional[0].kind === 'strength' && outcome.additional[0].status === 'unknown' &&
      outcome.resistance.status === 'known', 'STRENGTH');
    if (['elastic-not-thermal','wrong-form','missing-thermal'].includes(name)) check(outcome.status === 'unknown' &&
      outcome.thermal.status === 'unknown' && outcome.insulation.status === 'pass' && outcome.resistance.status === 'unknown', 'INCOMPATIBLE');
    if (name === 'bounds-required') check(outcome.status === 'unknown' && outcome.thermal.status === 'unknown' &&
      outcome.insulation.status === 'unknown' && outcome.resistance.status === 'known', 'BOUNDS');
    part(root, 'project').value = ''; part(root, 'export').click();
    await wait(() => status(root) === 'Project JSON ready to copy.');
    const text = part(root, 'project').value, doc = JSON.parse(text).revisions.at(-1).document;
    const result = doc.authoredRecords[0].result;
    check(canonical(result.inputs.bundle) === canonical(bundle) && await hash(result.inputs) === source.inputsSHA256 &&
      await hash(result.definition) === binding.definitionSHA256 && await hash(result.results[0].artifact.value) === binding.outputSHA256 &&
      canonical(result.results[0].receipt) === canonical(binding.receipt), 'EXPORT_BINDING');
    const imported = await reopenSyntheticThermalProject(text);
    check(imported.trust === 'integrity-checked-untrusted' && await rejected(() => exportSyntheticThermalProject(imported.result)), 'NO_NATIVE_AUTHORITY');
    await click(root, 'reopen', 'Imported evidence inspected.');
    check(part(root, 'identity').textContent.startsWith('Imported, integrity checked only'), 'IMPORT_TRUST');
    part(root, 'project').value = ''; part(root, 'export').click();
    await wait(() => status(root) === 'Project JSON ready to copy.');
    check(part(root, 'project').value === text, 'EXACT_REEXPORT');
    rows.push({ fixture: name, sourceSHA256: bundle.sourceSHA256, inputsSHA256: source.inputsSHA256,
      definitionSHA256: binding.definitionSHA256, outputSHA256: binding.outputSHA256,
      status: outcome.status, thermal: outcome.thermal.status, resistance: outcome.resistance.status, projectSHA256: await sha256Text(text) });
  }
  const original = JSON.parse(part(root, 'project').value), rev = original.revisions.at(-1), record = rev.document.authoredRecords[0];
  for (const node of [record.result.results[0], record.result.outputs[0]]) {
    node.artifact.value.qualifications.scientificAdmission = true;
    node.artifact.sha256 = await hash(node.artifact.value); node.receipt.outputSHA256 = node.artifact.sha256;
  }
  const { sha256: _old, ...body } = record; record.sha256 = await hash(body);
  rev.hash = await sha256Text(JSON.stringify(rev.document));
  check(await rejected(() => reopenSyntheticThermalProject(JSON.stringify(original))), 'RESEALED_TAMPER');
  part(root, 'project').value = JSON.stringify(original); part(root, 'reopen').click();
  await wait(() => status(root).startsWith('Operation rejected:'));
  check(part(root, 'identity').textContent.includes('missing-thermal'), 'PRIOR_RETAINED');
  part(root, 'fixture').value = ''; part(root, 'run').click();
  check(status(root) === 'Choose a declared synthetic fixture.', 'UNKNOWN_CASE');
  return rows;
}
async function isolation() {
  const a = document.createElement('div'), b = document.createElement('div'); document.body.append(a,b);
  const first = mountSyntheticThermal(a, { prefix: 'fixture-a-' }), second = mountSyntheticThermal(b, { prefix: 'fixture-b-' });
  const old = a.firstElementChild; part(a, 'run').click(); first.dispose(); first.dispose();
  const replacement = mountSyntheticThermal(a, { prefix: 'fixture-new-' });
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
    const rows = await cases(document.getElementById('chain-thermal-panel'));
    check(fetchCount === before, 'INERT_NETWORK');
    sessionStorage.setItem('synthetic-thermal-fixture', JSON.stringify(rows));
    location.href = '/apps/web/chain-thermal/index.html?nonce=' + encodeURIComponent(nonce);
  } else {
    phase = 'STANDALONE'; await wait(() => status(document.getElementById('chain-thermal-root')) === 'Ready for a declared synthetic fixture.');
    const embedded = JSON.parse(sessionStorage.getItem('synthetic-thermal-fixture'));
    sessionStorage.removeItem('synthetic-thermal-fixture');
    const before = fetchCount, rows = await cases(document.getElementById('chain-thermal-root'));
    check(fetchCount === before && embedded?.length === names.length && rows.length === names.length, 'STANDALONE_NETWORK');
    for (const [i, row] of rows.entries()) {
      const { projectSHA256: _a, ...actual } = row, { projectSHA256: _b, ...expected } = embedded[i];
      check(canonical(actual) === canonical(expected), 'CROSS_VIEW_BINDING');
    }
    report = { ok: true, embedded, standalone: rows, isolated: true, disposalObservationMs: 250,
      inertFetchRequests: 0, resealedTamperRejected: true, importedNativeAuthorityDenied: true };
  }
} catch (error) { report = { ok: false, phase, code: String(error.message).slice(0, 96) }; }
if (report) await realFetch('/__synthetic_thermal_result', { method: 'POST', headers: { 'Content-Type': 'application/json',
  'X-Fixture-Nonce': nonce }, body: JSON.stringify(report) });
