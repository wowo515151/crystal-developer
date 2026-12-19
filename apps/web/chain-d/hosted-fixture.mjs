import '/apps/web/chain-d/entry.mjs';

const el = id => document.getElementById(id);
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
const status = () => el('status').textContent;
const close = (a, b) => Number.isFinite(a) && Math.abs(a - b) <= 1e-10;
async function run() {
  const cases = [];
  for (const reduced of [false, true]) {
    el('path').click();
    if (reduced) { el('sites').value = 'C,B'; el('modes').value = '1'; }
    el('run').click();
    await wait(() => status() === 'Result retained. Inspect step outcomes.' || status().startsWith('Operation rejected:'));
    check(status() === 'Result retained. Inspect step outcomes.', 'RUN');
    const source = JSON.parse(el('source').textContent), mapping = JSON.parse(el('mapping').textContent);
    const metrics = JSON.parse(el('metrics').textContent);
    const steps = Array.from(el('steps').children, li => ({ title: li.firstElementChild.textContent,
      detail: JSON.parse(li.lastElementChild.textContent) }));
    const expectedMap = reduced ? [['C',2,0],['B',1,1]] : [['C',2,0],['B',1,1],['A',0,2]];
    const edges = reduced ? [[0,1]] : [[0,1],[1,2]];
    check(source.source.id === 'synthetic:line' && /^[0-9a-f]{64}$/.test(source.source.sha256) &&
      el('identity').textContent.includes(source.source.sha256) &&
      same(source.sites.map(site => site.id), ['A','B','C','Unused']) &&
      source.parameters.contactRule === 'distance-lt-cutoff' && source.parameters.cutoffAngstrom === 2 &&
      same(mapping.mapping.map(m => [m.sourceId,m.sourceIndex,m.modelIndex]), expectedMap) && same(mapping.edges, edges), 'MAPPING');
    check(steps.length === 2 && steps[0].title === 'contacts · succeeded' && steps[1].title === 'gnm · succeeded' &&
      steps.every(step => /^[0-9a-f]{64}$/.test(step.detail.artifactSHA256) && step.detail.receipt), 'STEPS');
    const eigen = metrics.filter(m => m.label.startsWith('GNM positive eigenvalue')).map(m => m.value);
    if (!reduced) check(eigen.length === 2 && eigen.every((v,i) => close(v, [1,3][i])), 'EIGEN');
    el('project').value = ''; el('export').click();
    await wait(() => status() === 'Project JSON ready to copy.' || status().startsWith('Export rejected:'));
    check(status() === 'Project JSON ready to copy.', 'EXPORT');
    const project = el('project').value, doc = JSON.parse(project).revisions.at(-1).document;
    const result = doc.authoredRecords[0].result;
    check(same(JSON.parse(doc.source.source).source, source.source) &&
      same(result.inputs.record.sites, source.sites) && same(result.definition.nodes[0].parameters, source.parameters) &&
      same(result.results[0].artifact.value.mapping, mapping.mapping) && same(result.results[0].artifact.value.edges, edges) &&
      same(result.outputs[0].artifact.value.result.metrics, metrics), 'EXPORT_BINDING');
    const values = result.outputs[0].artifact.value.result.network.nodeValues;
    if (!reduced) check(values.length === 3 && values.every((v,i) => close(v, [5/9,2/9,5/9][i])), 'FLUCTUATION');
    const projectSHA256 = await digest(project);
    el('reopen').click();
    await wait(() => status() === 'Imported evidence inspected. It remains untrusted.' || status().startsWith('Operation rejected:'));
    check(status() === 'Imported evidence inspected. It remains untrusted.' &&
      el('identity').textContent.startsWith('Imported, untrusted') && same(JSON.parse(el('mapping').textContent), mapping), 'REOPEN');
    el('export').click();
    await wait(() => status() === 'Project JSON ready to copy.' || status().startsWith('Export rejected:'));
    check(await digest(el('project').value) === projectSHA256, 'REEXPORT');
    cases.push({ selection: expectedMap, edges, sourceSHA256: source.source.sha256, projectSHA256, eigen,
      relativeNodeValues: values, steps: steps.map(step => step.title) });
  }
  el('overlap').click(); el('run').click();
  await wait(() => status() === 'Result retained. Inspect step outcomes.' || status().startsWith('Operation rejected:'));
  const steps = Array.from(el('steps').children, li => li.firstElementChild.textContent);
  check(status() === 'Result retained. Inspect step outcomes.' &&
    JSON.parse(el('source').textContent).source.id === 'synthetic:coincident' &&
    el('metrics').textContent === 'Model withheld. Inspect step outcomes.' &&
    steps.length === 2 && steps[0].startsWith('contacts · failed') && steps[1].startsWith('gnm · skipped'), 'COINCIDENT');
  return { ok: true, cases, coincident: { modelWithheld: true, steps } };
}
let report;
try { report = await run(); } catch (error) { report = { ok: false, code: String(error.message).slice(0, 64) }; }
await fetch('/__chain_d_fixture_result', { method: 'POST', headers: { 'Content-Type': 'application/json',
  'X-Fixture-Nonce': new URL(location.href).searchParams.get('nonce') }, body: JSON.stringify(report) });
