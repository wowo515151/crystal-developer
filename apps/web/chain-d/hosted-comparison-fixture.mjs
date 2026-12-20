// Authored DOM cohort. Uses the real view, controller and native operator.
const check = (value, code) => { if (!value) throw Error(code); };
const el = id => document.getElementById(id);
const part = (root, name) => root.querySelector(`[data-part="${name}"]`);
const status = root => part(root, 'status').textContent;
const json = (root, name) => JSON.parse(part(root, name).textContent);
const wait = async predicate => {
  const deadline = performance.now() + 15000;
  while (!predicate()) {
    check(performance.now() < deadline, 'DOM_TIMEOUT');
    await new Promise(resolve => setTimeout(resolve, 25));
  }
};
async function action(root, button, expected) {
  part(root, button).click();
  await wait(() => status(root).startsWith(expected) || status(root).includes('rejected:'));
  check(status(root).startsWith(expected), 'ACTION_REJECTED');
}
function parameters(root, cutoff, modes) {
  part(root, 'cutoff').value = String(cutoff); part(root, 'modes').value = String(modes);
}
function select(root, index) {
  part(root, 'alternative').value = String(index);
  part(root, 'alternative').dispatchEvent(new Event('change'));
  check(status(root) === 'Selected retained alternative.', 'SELECT');
}
const close = (a, b) => Math.abs(a - b) <= 1e-10;
const eigen = row => row.metrics?.filter(m => m.label.startsWith('GNM positive eigenvalue')).map(m => m.value);
const fluctuations = row => row.metrics?.filter(m => m.label.startsWith('GNM relative fluctuation site')).map(m => m.value);
const near = (a, b) => Array.isArray(a) && a.length === b.length && a.every((v, i) => close(v, b[i]));
const digest = async text => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))),
  byte => byte.toString(16).padStart(2, '0')).join('');
async function exported(root, row) {
  await action(root, 'export', 'Project JSON ready to copy.');
  const text = part(root, 'project').value;
  const result = JSON.parse(text).revisions.at(-1).document.authoredRecords[0].result;
  const projection = result.results[0], model = result.results[1];
  check(result.inputs.record.source.sha256 === row.source.sha256 &&
    result.definitionSHA256 === row.definitionSHA256 && result.inputsSHA256 === row.inputsSHA256 &&
    (projection.artifact?.sha256 ?? null) === row.projectionSHA256 &&
    (model.artifact?.sha256 ?? null) === row.artifactSHA256 && model.status === row.status, 'EXPORT_BINDING');
  return { text, sha256: await digest(text) };
}
async function exercise(root, workbench) {
  part(root, 'fixture').value = 'line'; part(root, 'sites').value = 'C,B,A'; parameters(root, 2, 2);
  await action(root, 'run', 'Result retained.');
  parameters(root, 2.01, 2); await action(root, 'compare', 'Comparison completed.');
  const rows = json(root, 'comparison'), [path, complete] = rows;
  check(rows.length === 2 && path.source.sha256 === complete.source.sha256 &&
    path.inputsSHA256 === complete.inputsSHA256 && path.definitionSHA256 !== complete.definitionSHA256 &&
    path.coordinateUnits === 'angstrom' && path.contactRule === 'distance-lt-cutoff' &&
    path.cutoffAngstrom === 2 && complete.cutoffAngstrom === 2.01 && path.modeCount === 2 && complete.modeCount === 2, 'LINEAGE');
  check(JSON.stringify(path.mapping.map(m => [m.sourceId,m.sourceIndex,m.modelIndex])) ===
    '[["C",2,0],["B",1,1],["A",0,2]]' && JSON.stringify(path.edges) === '[[0,1],[1,2]]' &&
    JSON.stringify(complete.edges) === '[[0,1],[0,2],[1,2]]', 'STRICT_CONTACTS');
  check(path.status === 'succeeded' && complete.status === 'succeeded' &&
    near(eigen(path), [1,3]) && near(fluctuations(path), [5/9,2/9,5/9]) &&
    near(eigen(complete), [3,3]) && near(fluctuations(complete), [2/9,2/9,2/9]), 'REFERENCE_MODES');
  const second = await exported(root, complete);
  if (workbench) await action(root, 'save-evidence', 'Evidence retained in ');
  select(root, 0); const first = await exported(root, path);
  parameters(root, 2.01, 1); await action(root, 'compare', 'Comparison completed.');
  const split = json(root, 'comparison');
  check(split.length === 2 && split[0].artifactSHA256 === path.artifactSHA256 &&
    split[1].status === 'failed' && split[1].metrics === null && split[1].artifactSHA256 === null, 'DEGENERATE_SPLIT');
  await exported(root, split[1]);
  parameters(root, 1, 2); await action(root, 'compare', 'Comparison completed.');
  const disconnected = json(root, 'comparison');
  check(disconnected.length === 2 && disconnected[0].artifactSHA256 === path.artifactSHA256 &&
    disconnected[1].status === 'skipped' && disconnected[1].metrics === null &&
    disconnected[1].receipts[0].status === 'failed', 'DISCONNECTED');
  parameters(root, 2.01, 2); part(root, 'compare').click(); part(root, 'cancel').click();
  await new Promise(resolve => setTimeout(resolve, 250));
  check(status(root) === 'Pending operation superseded. Prior result retained.' &&
    JSON.stringify(json(root, 'comparison')) === JSON.stringify(disconnected), 'CANCEL_PRESERVATION');
  part(root, 'project').value = second.text; await action(root, 'reopen', 'Imported evidence inspected.');
  check(part(root, 'identity').textContent.startsWith('Imported, untrusted') && part(root, 'compare').disabled &&
    (!workbench || part(root, 'save-evidence').disabled), 'IMPORTED_INERT');
  await action(root, 'export', 'Project JSON ready to copy.');
  check(await digest(part(root, 'project').value) === second.sha256, 'REEXPORT');
  return { source: path.source.sha256, rows: rows.map(({ source, frame, coordinateUnits, siteIds, cutoffAngstrom, modeCount,
    contactRule, definitionSHA256, inputsSHA256, mapping, edges, projectionSHA256, artifactSHA256, status, ...rest }) =>
    ({ source, frame, coordinateUnits, siteIds, cutoffAngstrom, modeCount, contactRule, definitionSHA256, inputsSHA256,
      mapping, edges, projectionSHA256, artifactSHA256, status, eigen: eigen(rest), relativeNodeValues: fluctuations(rest) })),
    firstExportSHA256: first.sha256, secondExportSHA256: second.sha256,
    negative: [split[1].status, disconnected[1].status], cancelledPreserved: true, importedInert: true };
}
const nonce = new URL(location.href).searchParams.get('nonce');
let report;
try {
  if (location.pathname === '/index.html') {
    await wait(() => el('chain-f-panel').querySelector('[data-part="status"]').textContent === 'Source studies loaded.');
    el('title').value = 'Declared D alternatives'; el('create').click();
    await wait(() => el('project-state').textContent.includes('indexeddb'));
    const embedded = await exercise(el('chain-d-panel'), true);
    sessionStorage.setItem('chain-d-comparison', JSON.stringify(embedded));
    location.href = '/apps/web/chain-d/index.html?nonce=' + encodeURIComponent(nonce);
  } else {
    const embedded = JSON.parse(sessionStorage.getItem('chain-d-comparison')); sessionStorage.removeItem('chain-d-comparison');
    const standalone = await exercise(el('chain-d-root'), false);
    check(embedded?.source === standalone.source && JSON.stringify(embedded.rows) === JSON.stringify(standalone.rows), 'MOUNT_PARITY');
    report = { ok: true, embedded, standalone, tolerance: 1e-10, noProvider: true };
  }
} catch (error) { report = { ok: false, code: String(error.message).slice(0, 64) }; }
if (report) await fetch('/__chain_d_comparison_result', { method: 'POST', headers: { 'Content-Type': 'application/json',
  'X-Fixture-Nonce': nonce }, body: JSON.stringify(report) });
