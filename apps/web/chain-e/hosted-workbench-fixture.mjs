import { mountChainE } from './view.mjs';

const check = (condition, code) => { if (!condition) throw Error(code); };
const part = (root, name) => root.querySelector(`[data-part="${name}"]`);
const wait = async predicate => {
  const deadline = performance.now() + 10000;
  while (!predicate()) {
    if (performance.now() >= deadline) throw Error('DOM_TIMEOUT');
    await new Promise(resolve => setTimeout(resolve, 25));
  }
};
const digest = async text => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))),
  byte => byte.toString(16).padStart(2, '0')).join('');
const status = root => part(root, 'status').textContent;
async function cases(root) {
  const rows = [];
  for (const [fixture, indices, spacing] of [['cubic',[1,0,0],4],['orthorhombic',[1,1,0],6 / Math.sqrt(13)]]) {
    part(root, 'fixture').value = fixture;
    ['h','k','l'].forEach((name, index) => { part(root, name).value = String(indices[index]); });
    part(root, 'run').click();
    await wait(() => status(root).startsWith('Native chain completed.') || status(root).startsWith('Run rejected:'));
    check(status(root).startsWith('Native chain completed.'), 'RUN_REJECTED');
    const source = JSON.parse(part(root, 'source').textContent).source;
    const plane = JSON.parse(part(root, 'plane').textContent);
    const steps = Array.from(part(root, 'steps').children, li => JSON.parse(li.lastElementChild.textContent));
    check(source.id === 'synthetic:' + fixture && /^[0-9a-f]{64}$/.test(source.sha256) &&
      part(root, 'identity').textContent.includes(source.sha256), 'SOURCE');
    check(JSON.stringify(plane.millerIndices) === JSON.stringify(indices) && Math.abs(plane.dSpacingAngstrom - spacing) < 1e-12 &&
      JSON.parse(part(root, 'mapping').textContent).sites.length === 2 && steps.length === 2 &&
      steps.every(step => /^[0-9a-f]{64}$/.test(step.artifactSHA256)), 'GEOMETRY');
    part(root, 'package').value = '';
    part(root, 'export').click();
    await wait(() => status(root) === 'Portable JSON ready in the text field.' || status(root).startsWith('Export rejected:'));
    const project = part(root, 'package').value, doc = JSON.parse(project).revisions.at(-1).document;
    const result = doc.authoredRecords[0].result;
    check(result.inputs.record.source.sha256 === source.sha256 &&
      JSON.stringify(result.definition.nodes.find(node => node.id === 'plane').parameters.millerIndices) === JSON.stringify(indices) &&
      JSON.stringify(result.results.map(node => node.artifact.sha256)) === JSON.stringify(steps.map(step => step.artifactSHA256)), 'EXPORT_BINDING');
    const projectSHA256 = await digest(project);
    part(root, 'reopen').click();
    await wait(() => status(root) === 'Integrity checked. Imported evidence remains unverified.' || status(root).startsWith('Package rejected:'));
    check(status(root) === 'Integrity checked. Imported evidence remains unverified.' &&
      part(root, 'identity').textContent.startsWith('Imported, integrity checked only') &&
      part(root, 'identity').textContent.includes(source.sha256), 'REOPEN');
    part(root, 'export').click();
    await wait(() => status(root) === 'Portable JSON ready in the text field.' || status(root).startsWith('Export rejected:'));
    check(await digest(part(root, 'package').value) === projectSHA256, 'REEXPORT');
    rows.push({ fixture, indices, sourceSHA256: source.sha256, inputsSHA256: result.inputsSHA256,
      definitionSHA256: result.definitionSHA256, artifacts: steps.map(step => step.artifactSHA256),
      dSpacingAngstrom: plane.dSpacingAngstrom, projectSHA256 });
  }
  return rows;
}
async function isolation() {
  const a = document.createElement('div'), b = document.createElement('div');
  document.body.append(a, b);
  const first = mountChainE(a, { prefix: 'fixture-a-' }), second = mountChainE(b, { prefix: 'fixture-b-' });
  const oldRoot = a.firstElementChild;
  part(a, 'run').click(); first.dispose();
  const replacement = mountChainE(a, { prefix: 'fixture-replacement-' });
  await new Promise(resolve => setTimeout(resolve, 250));
  check(!oldRoot.isConnected && status(a) === 'Ready for a declared fixture.' && status(b) === 'Ready for a declared fixture.' &&
    part(a, 'identity').textContent === 'No result yet.' && part(b, 'identity').textContent === 'No result yet.' &&
    part(a, 'run').id !== part(b, 'run').id, 'DISPOSAL_ISOLATION');
  replacement.dispose(); second.dispose(); a.remove(); b.remove();
  return true;
}
const nonce = new URL(location.href).searchParams.get('nonce');
let report;
try {
  if (location.pathname === '/index.html') {
    const root = document.getElementById('chain-e-panel');
    check(root && part(root, 'run'), 'WORKBENCH_MOUNT');
    const isolated = await isolation(), rows = await cases(root);
    sessionStorage.setItem('chain-e-workbench-fixture', JSON.stringify({ isolated, rows }));
    location.href = '/apps/web/chain-e/index.html?nonce=' + encodeURIComponent(nonce);
  } else {
    const embedded = JSON.parse(sessionStorage.getItem('chain-e-workbench-fixture'));
    sessionStorage.removeItem('chain-e-workbench-fixture');
    const rows = await cases(document.getElementById('chain-e-root'));
    check(embedded?.isolated === true && embedded.rows.length === rows.length, 'EMBEDDED_REPORT');
    for (const [i, row] of rows.entries()) {
      const { projectSHA256: _a, ...actual } = row;
      const { projectSHA256: _b, ...expected } = embedded.rows[i];
      check(JSON.stringify(actual) === JSON.stringify(expected), 'CROSS_VIEW_BINDING');
    }
    report = { ok: true, isolated: true, embedded: embedded.rows, standalone: rows };
  }
} catch (error) { report = { ok: false, code: String(error.message).slice(0, 64) }; }
if (report) await fetch('/__chain_e_workbench_result', { method: 'POST', headers: { 'Content-Type': 'application/json',
  'X-Fixture-Nonce': nonce }, body: JSON.stringify(report) });
