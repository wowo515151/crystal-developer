// Hosted-only DOM driver for the real graph mounts and native services.
import { canonical } from '/packages/imports/src/json.js';
const check = (value, code) => { if (!value) throw Error(code); };
const part = (root, name) => root.querySelector(`[data-part="${name}"]`);
const status = root => part(root, 'status').textContent;
const same = (a, b) => canonical(a) === canonical(b);
const digest = async text => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))),
  byte => byte.toString(16).padStart(2, '0')).join('');
const nonce = new URL(location.href).searchParams.get('nonce');
let phase = 'INIT';
async function wait(predicate) {
  const deadline = performance.now() + 15000;
  while (!predicate()) {
    check(performance.now() < deadline, 'DOM_TIMEOUT');
    await new Promise(resolve => setTimeout(resolve, 25));
  }
}
async function run(root, preset, expected) {
  part(root, 'preset').value = preset; part(root, 'run').click();
  await wait(() => status(root) === 'Graph outcomes retained.' || status(root).startsWith('Graph rejected:'));
  check(status(root).startsWith(expected), 'RUN_' + preset.toUpperCase());
}
async function exported(root) {
  part(root, 'package').value = ''; part(root, 'export').click();
  await wait(() => status(root) === 'Graph package ready in text.' || status(root).startsWith('Export rejected:'));
  check(status(root) === 'Graph package ready in text.', 'EXPORT');
  return part(root, 'package').value;
}
async function reopen(root, text, expected) {
  part(root, 'package').value = text; part(root, 'reopen').click();
  await wait(() => status(root).startsWith('Graph package checked.') || status(root).startsWith('Package rejected:'));
  check(status(root).startsWith(expected), 'REOPEN');
}
async function cases(root) {
  phase = 'SUCCESS'; await run(root, 'triangles', 'Graph outcomes retained.');
  const identity = JSON.parse(part(root, 'identity').textContent);
  const collection = JSON.parse(part(root, 'collection').textContent);
  check(identity.trust === 'native' && identity.outcomes.length === 5 &&
    identity.outcomes.every(node => node.status === 'succeeded' && /^[a-f0-9]{64}$/.test(node.artifactSHA256)), 'OUTCOMES');
  check(identity.inputs.left.source.id === 'triangle345' && identity.inputs.right.source.id === 'triangleEqual' &&
    collection.entries.length === 2 && collection.entries.every((entry, index) => {
      const projection = identity.outcomes.find(n => n.id === entry.projection.node);
      const histogram = identity.outcomes.find(n => n.id === entry.histogram.node);
      return entry.port === ['left','right'][index] && entry.source.id === identity.inputs[entry.input].source.id &&
        entry.histogram.port === 'result' && entry.histogram.artifactSHA256 === histogram.artifactSHA256 &&
        entry.projection.artifactSHA256 === projection.artifactSHA256;
    }), 'LINEAGE');
  const selection = part(root, 'selection'); selection.value = 'leftHist'; selection.dispatchEvent(new Event('change'));
  const selected = JSON.parse(part(root, 'selected').textContent);
  check(selected.definition.operator === 'pair-distance-histogram@1' && selected.outcome.status === 'succeeded' &&
    selected.outcome.artifact.value.pairMeasurement.distanceAngstrom === 5, 'SELECTED');
  const text = await exported(root), packageData = JSON.parse(text);
  check(packageData.selection.node === 'leftHist' && packageData.selection.artifactSHA256 === selected.outcome.artifact.sha256 &&
    packageData.result.definitionSHA256 === identity.definitionSHA256 && packageData.result.inputsSHA256 === identity.inputsSHA256 &&
    same(packageData.result.inputs, identity.inputs), 'PACKAGE_BINDING');
  phase = 'REOPEN'; await reopen(root, text, 'Graph package checked.');
  const imported = JSON.parse(part(root, 'selected').textContent);
  check(imported.trust === 'integrity-checked-untrusted' && same(imported.selection, selected.selection) &&
    same(imported.outcome, selected.outcome), 'IMPORTED');
  check(await exported(root) === text, 'REEXPORT');

  const bad = structuredClone(packageData); bad.selection.artifactSHA256 = '0'.repeat(64);
  await reopen(root, JSON.stringify(bad), 'Package rejected:');
  const input = part(root, 'package'), feedback = part(root, 'package-feedback');
  check(input.getAttribute('aria-invalid') === 'true' && input.getAttribute('aria-describedby') === feedback.id
    && document.getElementById(feedback.id) === feedback && document.activeElement === input, 'FEEDBACK');
  input.value = '{'; input.dispatchEvent(new Event('input', { bubbles: true }));
  check(!input.hasAttribute('aria-invalid') && feedback.textContent === '', 'FEEDBACK_CLEAR');
  input.value = text; input.dispatchEvent(new Event('input', { bubbles: true }));
  part(root, 'reopen').click();
  check(status(root) === 'Inspecting graph package.' && !input.disabled, 'INSPECTION_PENDING');
  input.value = 'edited'; input.dispatchEvent(new Event('input', { bubbles: true }));
  await new Promise(done => setTimeout(done, 250));
  check(status(root) === 'Inspection superseded. Prior evidence is unchanged.' && !input.hasAttribute('aria-invalid'), 'EDIT_PENDING');
  check(await exported(root) === text, 'PRIOR_EXPORT');

  check(JSON.parse(part(root, 'selected').textContent).trust === 'integrity-checked-untrusted', 'PRESERVE');
  phase = 'INVALID'; await run(root, 'invalid-port', 'Graph rejected:');
  check(JSON.parse(part(root, 'selected').textContent).trust === 'integrity-checked-untrusted', 'INVALID_PRESERVE');
  phase = 'FAILURE'; await run(root, 'range-failure', 'Graph outcomes retained.');
  const failed = JSON.parse(part(root, 'identity').textContent);
  check(same(failed.outcomes.map(node => node.status), ['succeeded','succeeded','failed','skipped','skipped']) &&
    part(root, 'collection').textContent.startsWith('Collection withheld'), 'FAILURE_DENOMINATOR');
  return { definition: identity.definitionSHA256, inputs: identity.inputsSHA256,
    artifacts: identity.outcomes.map(node => node.artifactSHA256), package: await digest(text),
    failure: failed.outcomes.map(node => node.status), feedback: true };
}
async function isolation() {
  const { mountChainAGraph } = await import('./view.mjs');
  const a = document.createElement('div'), b = document.createElement('div'); document.body.append(a,b);
  const first = mountChainAGraph(a, { prefix: 'test-first-' }), second = mountChainAGraph(b, { prefix: 'test-second-' });
  const old = a.firstElementChild, button = part(a, 'run');
  check(button.id !== part(b, 'run').id, 'PREFIX');
  first.dispose(); first.dispose(); button.click();
  check(!old.isConnected && status(b) === 'Ready.', 'DISPOSE');
  await run(b, 'triangles', 'Graph outcomes retained.');
  second.dispose(); a.remove(); b.remove(); return true;
}
let report;
try {
  if (location.pathname === '/index.html') {
    phase = 'WORKBENCH'; const root = document.getElementById('chain-a-graph-panel');
    await wait(() => root && part(root, 'run'));
    const isolated = await isolation(), row = await cases(root);
    sessionStorage.setItem('chain-a-graph-fixture', JSON.stringify({ isolated, row }));
    location.href = '/apps/web/chain-a-graph/index.html?nonce=' + encodeURIComponent(nonce);
  } else {
    phase = 'STANDALONE'; const prior = JSON.parse(sessionStorage.getItem('chain-a-graph-fixture'));
    sessionStorage.removeItem('chain-a-graph-fixture');
    const root = document.getElementById('chain-a-graph-root'); await wait(() => root && part(root, 'run'));
    const row = await cases(root);
    check(prior?.isolated && same(prior.row, row), 'CROSS_VIEW');
    report = { ok: true, isolated: true, workbench: prior.row, standalone: row };
  }
} catch (error) { report = { ok: false, code: phase + '_' + String(error.message).replace(/[^A-Z_0-9]/g, '').slice(0, 48) }; }
if (report) await fetch('/__chain_a_graph_result', { method: 'POST', headers: {
  'Content-Type': 'application/json', 'X-Fixture-Nonce': nonce }, body: JSON.stringify(report) });
