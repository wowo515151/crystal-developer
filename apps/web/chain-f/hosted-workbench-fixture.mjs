import { mountChainF } from './view.mjs';
import { canonical } from '/packages/imports/src/json.js';

const check = (condition, code) => { if (!condition) throw Error(code); };
const part = (root, name) => root.querySelector(`[data-part="${name}"]`);
const status = root => part(root, 'status').textContent;
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const hash = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);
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
  await wait(() => status(root) === 'Source studies loaded.' || status(root).startsWith('Source studies unavailable:'));
  check(status(root) === 'Source studies loaded.', 'LOAD');
  const rows = [], unknowns = ['recovery','acceptance','energy','prices'];
  for (const [study, missing, price] of [
    ['synthetic:reference:pellet-a', [], '35'],
    ['synthetic:reference:pellet-b', [], '40'],
    ['synthetic:reference:pellet-a', unknowns, null]
  ]) {
    part(root, 'study').value = study;
    for (const input of part(root, 'unknowns').querySelectorAll('input')) input.checked = missing.includes(input.value);
    part(root, 'run').click();
    await wait(() => status(root) === 'Native case retained. Inspect the conditional evidence.' || status(root).startsWith('Run rejected:'));
    check(status(root) === 'Native case retained. Inspect the conditional evidence.', 'RUN');
    const summary = JSON.parse(part(root, 'summary').textContent), inputs = JSON.parse(part(root, 'inputs').textContent);
    const steps = JSON.parse(part(root, 'steps').textContent);
    check(summary.trust === 'native-produced' && summary.study === study && summary.currency === 'CAD' &&
      inputs.source.studyId === study && hash(inputs.source.sourceBindingSHA256) && hash(inputs.caseSHA256) &&
      same(inputs.declaredUnreported, missing), 'SOURCE');
    check(same(steps.map(step => [step.id, step.status]), [['route','succeeded'],['flow','succeeded'],['cost','succeeded']]) &&
      steps.every(step => hash(step.artifact?.sha256) && step.receipt), 'STEPS');
    if (price !== null) check(same(summary.costPerKgAccepted, { status: 'known', value: price }), 'PRICE');
    else check(summary.costPerKgAccepted?.status === 'unknown' && summary.financiallyRankable === false &&
      summary.missing.some(reason => reason.startsWith('energy:')) && summary.missing.some(reason => reason.includes('price')), 'UNKNOWN');
    part(root, 'export').click();
    await wait(() => status(root) === 'Portable JSON ready in the text field.' || status(root).startsWith('Export rejected:'));
    check(status(root) === 'Portable JSON ready in the text field.', 'EXPORT');
    const project = part(root, 'package').value, doc = JSON.parse(project).revisions.at(-1).document;
    const record = doc.authoredRecords[0], result = record.result;
    check(record.kind === 'chain-f-native' && same(JSON.parse(doc.source.source), inputs.source) &&
      same(doc.input.inputs.case, record.case) && same(record.case.source, inputs.source) &&
      record.case.caseSHA256 === inputs.caseSHA256 && same(record.case.unreported, missing) &&
      same(record.sourceStudy, inputs.original) && same(record.effective, inputs.effective) &&
      same(result.results.map(node => node.artifact), steps.map(step => step.artifact)) &&
      same(result.outputs[0].artifact.value.cost.costPerKgAccepted, summary.costPerKgAccepted), 'EXPORT_BINDING');
    for (const step of steps)
      check(await digest(canonical(step.artifact.value)) === step.artifact.sha256, 'ARTIFACT_DIGEST');
    const { id: costId, outputHash: costOutputSHA256, ...costBody } = result.outputs[0].artifact.value.cost;
    check(/^cost:[0-9a-f-]{36}$/.test(costId) && hash(costOutputSHA256) &&
      await digest(canonical(costBody)) === costOutputSHA256 &&
      costBody.currency === summary.currency && costBody.priceDate === summary.priceDate &&
      costBody.completeness === summary.completeness && costBody.financiallyRankable === summary.financiallyRankable &&
      same(costBody.costPerKgAccepted, summary.costPerKgAccepted) && same(costBody.missing, summary.missing), 'COST_BODY');
    const projectSHA256 = await digest(project);
    part(root, 'reopen').click();
    await wait(() => status(root) === 'Integrity checked. Imported evidence remains untrusted.' || status(root).startsWith('Package rejected:'));
    check(status(root) === 'Integrity checked. Imported evidence remains untrusted.' &&
      JSON.parse(part(root, 'summary').textContent).trust === 'integrity-checked-untrusted' &&
      JSON.parse(part(root, 'inputs').textContent).caseSHA256 === inputs.caseSHA256, 'REOPEN');
    part(root, 'export').click();
    await wait(() => status(root) === 'Portable JSON ready in the text field.' || status(root).startsWith('Export rejected:'));
    check(await digest(part(root, 'package').value) === projectSHA256, 'REEXPORT');
    part(root, 'package').value = '{invalid';
    part(root, 'reopen').click();
    await wait(() => status(root).startsWith('Package rejected:') || status(root) === 'Integrity checked. Imported evidence remains untrusted.');
    check(status(root).startsWith('Package rejected:') && JSON.parse(part(root, 'summary').textContent).trust === 'integrity-checked-untrusted' &&
      JSON.parse(part(root, 'inputs').textContent).caseSHA256 === inputs.caseSHA256, 'INVALID_PRESERVATION');
    rows.push({ study, unreported: missing, source: inputs.source, caseSHA256: inputs.caseSHA256,
      inputsSHA256: result.inputsSHA256, definitionSHA256: result.definitionSHA256,
      artifacts: steps.map(step => step.artifact.sha256), costId, costOutputSHA256, receipts: steps.map(step => step.receipt),
      costPerKgAccepted: summary.costPerKgAccepted, financiallyRankable: summary.financiallyRankable,
      steps: steps.map(step => step.id + ':' + step.status), projectSHA256 });
  }
  return rows;
}

async function isolation(client) {
  const a = document.createElement('div'), b = document.createElement('div'); document.body.append(a,b);
  const first = mountChainF(a, client, { prefix: 'fixture-a-' });
  const second = mountChainF(b, client, { prefix: 'fixture-b-' });
  const oldRoot = a.firstElementChild;
  first.dispose();
  const replacement = mountChainF(a, client, { prefix: 'fixture-replacement-' });
  await wait(() => status(a) === 'Source studies loaded.' && status(b) === 'Source studies loaded.');
  await new Promise(resolve => setTimeout(resolve, 250));
  check(!oldRoot.isConnected && status(a) === 'Source studies loaded.' && status(b) === 'Source studies loaded.' &&
    part(a, 'summary').textContent === 'No result.' && part(b, 'summary').textContent === 'No result.' &&
    part(a, 'run').id !== part(b, 'run').id, 'DISPOSAL_ISOLATION');
  replacement.dispose(); second.dispose(); a.remove(); b.remove(); return true;
}

const nonce = new URL(location.href).searchParams.get('nonce');
let report;
try {
  if (location.pathname === '/index.html') {
    const { chainFClient } = await import('/apps/web/owned-workbench/entry.mjs');
    check(document.getElementById('case-fields').children.length > 0 &&
      document.getElementById('chain-a-panel').firstElementChild && document.getElementById('chain-e-panel').firstElementChild &&
      document.getElementById('chain-d-panel').firstElementChild, 'WORKBENCH_READY');
    document.getElementById('read-study').click();
    await wait(() => document.getElementById('status').textContent.includes('Open or create a project first'));
    const isolated = await isolation(chainFClient), rows = await cases(document.getElementById('chain-f-panel'));
    sessionStorage.setItem('chain-f-workbench-fixture', JSON.stringify({ isolated, rows }));
    location.href = '/apps/web/chain-f/index.html?nonce=' + encodeURIComponent(nonce);
  } else {
    const embedded = JSON.parse(sessionStorage.getItem('chain-f-workbench-fixture'));
    sessionStorage.removeItem('chain-f-workbench-fixture');
    const rows = await cases(document.getElementById('chain-f-root'));
    check(embedded?.isolated === true && embedded.rows.length === rows.length, 'EMBEDDED_REPORT');
    for (const [index, row] of rows.entries()) {
      const { projectSHA256: _a, artifacts: actualArtifacts, costId: _actualId, ...actual } = row;
      const { projectSHA256: _b, artifacts: expectedArtifacts, costId: _expectedId, ...expected } = embedded.rows[index];
      // Cost IDs are generated per evaluation. The scientific body and the first two artifacts must agree.
      check(same(actual, expected) && same(actualArtifacts.slice(0, 2), expectedArtifacts.slice(0, 2)), 'CROSS_VIEW_BINDING');
    }
    report = { ok: true, isolated: true, workbenchReady: true, embedded: embedded.rows, standalone: rows };
  }
} catch (error) { report = { ok: false, code: String(error.message).slice(0, 64) }; }
if (report) await fetch('/__chain_f_workbench_result', { method: 'POST', headers: { 'Content-Type': 'application/json',
  'X-Fixture-Nonce': nonce }, body: JSON.stringify(report) });
