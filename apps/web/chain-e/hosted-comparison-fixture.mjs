// Authored DOM driver. No provider requests or numerical substitutions.
const check = (value, code) => { if (!value) throw Error(code); };
const el = id => document.getElementById(id);
const part = (root, name) => root.querySelector(`[data-part="${name}"]`);
const status = root => part(root, 'status').textContent;
const wait = async predicate => {
  const deadline = performance.now() + 15000;
  while (!predicate()) {
    check(performance.now() < deadline, 'DOM_TIMEOUT');
    await new Promise(resolve => setTimeout(resolve, 25));
  }
};
const digest = async text => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))),
  byte => byte.toString(16).padStart(2, '0')).join('');
async function action(root, button, expected) {
  part(root, button).click();
  await wait(() => status(root).startsWith(expected) || /rejected:/i.test(status(root)));
  check(status(root).startsWith(expected), 'ACTION_REJECTED');
}
function select(root, index) {
  part(root, 'alternative').value = String(index);
  part(root, 'alternative').dispatchEvent(new Event('change'));
  check(status(root) === 'Selected retained alternative.', 'SELECT');
}
function hkl(root, indices) {
  ['h','k','l'].forEach((name, i) => { part(root, name).value = String(indices[i]); });
}
async function exported(root, indices, source, spacing) {
  await action(root, 'export', 'Portable JSON ready');
  const text = part(root, 'package').value, result = JSON.parse(text).revisions.at(-1).document.authoredRecords[0].result;
  const plane = result.results.find(node => node.id === 'plane');
  check(result.inputs.record.source.sha256 === source &&
    JSON.stringify(result.definition.nodes.find(node => node.id === 'plane').parameters.millerIndices) === JSON.stringify(indices) &&
    (spacing === null ? plane.status === 'failed' && !plane.artifact : plane.status === 'succeeded' &&
      Math.abs(plane.artifact.value.plane.dSpacingAngstrom - spacing) < 1e-12), 'EXPORT_BINDING');
  return { text, sha256: await digest(text), definitionSHA256: result.definitionSHA256,
    inputsSHA256: result.inputsSHA256, artifactSHA256: plane.artifact?.sha256 ?? null, status: plane.status };
}
async function exercise(root, workbench) {
  part(root, 'fixture').value = 'orthorhombic'; hkl(root, [1,0,0]);
  await action(root, 'run', 'Native chain completed.');
  const source = JSON.parse(part(root, 'source').textContent).source.sha256;
  check(/^[0-9a-f]{64}$/.test(source) && Math.abs(JSON.parse(part(root, 'plane').textContent).dSpacingAngstrom - 2) < 1e-12, 'FIRST');
  hkl(root, [0,1,0]); await action(root, 'compare', 'Comparison completed.');
  const rows = JSON.parse(part(root, 'comparison').textContent);
  check(rows.length === 2 && rows.every(row => row.source.sha256 === source && row.status === 'succeeded' &&
    row.reciprocalConvention === 'A^-T-no-2pi' && row.reciprocalUnits === 'inverse-angstrom' &&
    row.spacingUnits === 'angstrom' && /^[0-9a-f]{64}$/.test(row.artifactSHA256)) &&
    JSON.stringify(rows[0].millerIndices) === '[1,0,0]' && JSON.stringify(rows[1].millerIndices) === '[0,1,0]' &&
    Math.abs(rows[0].dSpacingAngstrom - 2) < 1e-12 && Math.abs(rows[1].dSpacingAngstrom - 3) < 1e-12 &&
    rows[0].definitionSHA256 !== rows[1].definitionSHA256, 'COMPARISON');
  const second = await exported(root, [0,1,0], source, 3);
  if (workbench) await action(root, 'save-evidence', 'Evidence retained in ');
  select(root, 0); const first = await exported(root, [1,0,0], source, 2);
  if (workbench) await action(root, 'save-evidence', 'Evidence retained in ');
  hkl(root, [0,0,0]); await action(root, 'compare', 'Comparison completed.');
  const failed = JSON.parse(part(root, 'comparison').textContent);
  check(failed.length === 2 && failed[0].artifactSHA256 === rows[0].artifactSHA256 &&
    failed[1].status === 'failed' && failed[1].dSpacingAngstrom === null && failed[1].artifactSHA256 === null, 'FAILED_PRESERVED');
  const failure = await exported(root, [0,0,0], source, null);
  hkl(root, [1,1,0]); part(root, 'compare').click(); part(root, 'cancel').click();
  await new Promise(resolve => setTimeout(resolve, 250));
  check(status(root) === 'Pending operation superseded. Prior result retained.' &&
    JSON.stringify(JSON.parse(part(root, 'comparison').textContent)) === JSON.stringify(failed), 'CANCEL_PRESERVATION');
  part(root, 'package').value = second.text; await action(root, 'reopen', 'Integrity checked.');
  check(part(root, 'identity').textContent.startsWith('Imported, integrity checked only') && part(root, 'compare').disabled &&
    (!workbench || part(root, 'save-evidence').disabled), 'IMPORTED_INERT');
  await action(root, 'export', 'Portable JSON ready');
  check(await digest(part(root, 'package').value) === second.sha256, 'REEXPORT');
  const strip = ({ text, ...rest }) => rest;
  return { source, rows, first: strip(first), second: strip(second), failure: strip(failure), cancelledPreserved: true, importedInert: true };
}
const nonce = new URL(location.href).searchParams.get('nonce');
let report;
try {
  if (location.pathname === '/index.html') {
    await wait(() => el('chain-f-panel').querySelector('[data-part="status"]').textContent === 'Source studies loaded.');
    el('title').value = 'Declared E alternatives'; el('create').click();
    await wait(() => el('project-state').textContent.includes('indexeddb'));
    const embedded = await exercise(el('chain-e-panel'), true);
    sessionStorage.setItem('chain-e-comparison', JSON.stringify(embedded));
    location.href = '/apps/web/chain-e/index.html?nonce=' + encodeURIComponent(nonce);
  } else {
    const embedded = JSON.parse(sessionStorage.getItem('chain-e-comparison'));
    sessionStorage.removeItem('chain-e-comparison');
    const standalone = await exercise(el('chain-e-root'), false);
    check(embedded?.source === standalone.source && JSON.stringify(embedded.rows) === JSON.stringify(standalone.rows), 'MOUNT_PARITY');
    report = { ok: true, embedded, standalone, toleranceAngstrom: 1e-12, noProvider: true };
  }
} catch (error) { report = { ok: false, code: String(error.message).slice(0, 64) }; }
if (report) await fetch('/__chain_e_comparison_result', { method: 'POST', headers: { 'Content-Type': 'application/json',
  'X-Fixture-Nonce': nonce }, body: JSON.stringify(report) });
