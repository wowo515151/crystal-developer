import { mountChainD } from './view.mjs';

const check = (condition, code) => { if (!condition) throw Error(code); };
const part = (root, name) => root.querySelector(`[data-part="${name}"]`);
const status = root => part(root, 'status').textContent;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const close = (a, b) => Number.isFinite(a) && Math.abs(a - b) <= 1e-10;
const wait = async predicate => {
  const deadline = performance.now() + 15000;
  while (!predicate()) {
    if (performance.now() >= deadline) throw Error('DOM_TIMEOUT');
    await new Promise(resolve => setTimeout(resolve, 25));
  }
};
const digest = async text => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))),
  byte => byte.toString(16).padStart(2, '0')).join('');

async function cases(root) {
  const rows = [];
  for (const kind of ['full','reduced','coincident']) {
    part(root, kind === 'coincident' ? 'overlap' : 'path').click();
    if (kind === 'reduced') { part(root, 'sites').value = 'C,B'; part(root, 'modes').value = '1'; }
    part(root, 'run').click();
    await wait(() => status(root) === 'Result retained. Inspect step outcomes.' || status(root).startsWith('Operation rejected:'));
    check(status(root) === 'Result retained. Inspect step outcomes.', 'RUN');
    const source = JSON.parse(part(root, 'source').textContent), mapping = JSON.parse(part(root, 'mapping').textContent);
    const steps = Array.from(part(root, 'steps').children, li => ({ title: li.firstElementChild.textContent,
      detail: JSON.parse(li.lastElementChild.textContent) }));
    const expectedMap = kind === 'reduced' ? [['C',2,0],['B',1,1]] : [['C',2,0],['B',1,1],['A',0,2]];
    const edges = kind === 'reduced' ? [[0,1]] : [[0,1],[1,2]];
    let eigen = [], values = [];
    if (kind === 'coincident') {
      check(source.source.id === 'synthetic:coincident' && part(root, 'metrics').textContent === 'Model withheld. Inspect step outcomes.' &&
        steps.length === 2 && steps[0].title.startsWith('contacts · failed') && steps[1].title.startsWith('gnm · skipped'), 'COINCIDENT');
    } else {
      const metrics = JSON.parse(part(root, 'metrics').textContent);
      eigen = metrics.filter(m => m.label.startsWith('GNM positive eigenvalue')).map(m => m.value);
      values = metrics.filter(m => m.label.startsWith('GNM relative fluctuation site')).map(m => m.value);
      check(source.source.id === 'synthetic:line' && same(source.sites.map(site => site.id), ['A','B','C','Unused']) &&
        source.parameters.contactRule === 'distance-lt-cutoff' && source.parameters.cutoffAngstrom === 2 &&
        same(mapping.mapping.map(m => [m.sourceId,m.sourceIndex,m.modelIndex]), expectedMap) && same(mapping.edges, edges), 'MAPPING');
      check(steps.length === 2 && steps[0].title === 'contacts · succeeded' && steps[1].title === 'gnm · succeeded' &&
        steps.every(step => /^[0-9a-f]{64}$/.test(step.detail.artifactSHA256) && step.detail.receipt), 'STEPS');
      check(kind === 'full' ? eigen.length === 2 && eigen.every((v,i) => close(v, [1,3][i])) &&
        values.length === 3 && values.every((v,i) => close(v, [5/9,2/9,5/9][i])) :
        eigen.length === 1 && close(eigen[0], 2) && values.length === 2 && values.every(v => close(v, 1/4)), 'RELATIVE_VALUES');
    }
    part(root, 'project').value = ''; part(root, 'export').click();
    await wait(() => status(root) === 'Project JSON ready to copy.' || status(root).startsWith('Export rejected:'));
    check(status(root) === 'Project JSON ready to copy.', 'EXPORT');
    const project = part(root, 'project').value, doc = JSON.parse(project).revisions.at(-1).document;
    const result = doc.authoredRecords[0].result;
    check(same(JSON.parse(doc.source.source).source, source.source) && same(result.inputs.record.sites, source.sites) &&
      same(result.definition.nodes[0].parameters, source.parameters) &&
      same(result.results.map(node => node.artifact?.sha256 ?? null), steps.map(step => step.detail.artifactSHA256)), 'EXPORT_BINDING');
    if (kind !== 'coincident') check(same(result.results[0].artifact.value.mapping, mapping.mapping) &&
      same(result.results[0].artifact.value.edges, mapping.edges) && same(result.outputs[0].artifact.value.result.network.nodeValues, values), 'MODEL_BINDING');
    const projectSHA256 = await digest(project);
    part(root, 'reopen').click();
    await wait(() => status(root) === 'Imported evidence inspected. It remains untrusted.' || status(root).startsWith('Operation rejected:'));
    check(status(root) === 'Imported evidence inspected. It remains untrusted.' &&
      part(root, 'identity').textContent.startsWith('Imported, untrusted') && same(JSON.parse(part(root, 'mapping').textContent), mapping), 'REOPEN');
    part(root, 'export').click();
    await wait(() => status(root) === 'Project JSON ready to copy.' || status(root).startsWith('Export rejected:'));
    check(await digest(part(root, 'project').value) === projectSHA256, 'REEXPORT');
    rows.push({ kind, sourceId: source.source.id, sourceSHA256: source.source.sha256, inputsSHA256: result.inputsSHA256,
      definitionSHA256: result.definitionSHA256, artifacts: steps.map(step => step.detail.artifactSHA256),
      steps: steps.map(step => step.title), mapping, eigen, values, projectSHA256 });
  }
  return rows;
}
async function isolation() {
  const a = document.createElement('div'), b = document.createElement('div'); document.body.append(a,b);
  const first = mountChainD(a, { prefix: 'fixture-a-' }), second = mountChainD(b, { prefix: 'fixture-b-' });
  const oldRoot = a.firstElementChild;
  part(a, 'run').click(); first.dispose();
  const replacement = mountChainD(a, { prefix: 'fixture-replacement-' });
  await new Promise(resolve => setTimeout(resolve, 250));
  check(!oldRoot.isConnected && status(a) === 'Ready.' && status(b) === 'Ready.' &&
    part(a, 'identity').textContent === 'No result yet.' && part(b, 'identity').textContent === 'No result yet.' &&
    part(a, 'run').id !== part(b, 'run').id, 'DISPOSAL_ISOLATION');
  replacement.dispose(); second.dispose(); a.remove(); b.remove(); return true;
}
const nonce = new URL(location.href).searchParams.get('nonce');
let report;
try {
  if (location.pathname === '/index.html') {
    const root = document.getElementById('chain-d-panel');
    check(root && part(root, 'run'), 'WORKBENCH_MOUNT');
    const isolated = await isolation(), rows = await cases(root);
    sessionStorage.setItem('chain-d-workbench-fixture', JSON.stringify({ isolated, rows }));
    location.href = '/apps/web/chain-d/index.html?nonce=' + encodeURIComponent(nonce);
  } else {
    const embedded = JSON.parse(sessionStorage.getItem('chain-d-workbench-fixture'));
    sessionStorage.removeItem('chain-d-workbench-fixture');
    const rows = await cases(document.getElementById('chain-d-root'));
    check(embedded?.isolated === true && embedded.rows.length === rows.length, 'EMBEDDED_REPORT');
    for (const [i, row] of rows.entries()) {
      const { projectSHA256: _a, ...actual } = row;
      const { projectSHA256: _b, ...expected } = embedded.rows[i];
      check(same(actual, expected), 'CROSS_VIEW_BINDING');
    }
    report = { ok: true, isolated: true, embedded: embedded.rows, standalone: rows };
  }
} catch (error) { report = { ok: false, code: String(error.message).slice(0, 64) }; }
if (report) await fetch('/__chain_d_workbench_result', { method: 'POST', headers: { 'Content-Type': 'application/json',
  'X-Fixture-Nonce': nonce }, body: JSON.stringify(report) });
