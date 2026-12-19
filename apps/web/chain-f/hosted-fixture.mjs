import '/apps/web/chain-f/entry.mjs';

const el = id => document.getElementById(id);
const check = (condition, code) => { if (!condition) throw Error(code); };
const wait = async predicate => {
  const deadline = performance.now() + 15000;
  while (!predicate()) {
    if (performance.now() >= deadline) throw Error('DOM_TIMEOUT');
    await new Promise(resolve => setTimeout(resolve, 25));
  }
};
const digest = async text => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))),
  byte => byte.toString(16).padStart(2, '0')).join('');
const same = (a, b) => {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && same(a[key], b[key]));
};
const status = () => el('status').textContent;
async function run() {
  await wait(() => status() === 'Source studies loaded.' || status().startsWith('Source studies unavailable:'));
  check(status() === 'Source studies loaded.', 'LOAD');
  const cases = [];
  const unknowns = ['recovery','acceptance','energy','prices'];
  for (const [study, missing, price] of [
    ['synthetic:reference:pellet-a', [], '35'],
    ['synthetic:reference:pellet-b', [], '40'],
    ['synthetic:reference:pellet-a', unknowns, null]
  ]) {
    el('study').value = study;
    for (const input of el('unknowns').querySelectorAll('input')) input.checked = missing.includes(input.value);
    el('run').click();
    await wait(() => status() === 'Native case retained. Inspect the conditional evidence.' || status().startsWith('Run rejected:'));
    check(status() === 'Native case retained. Inspect the conditional evidence.', 'RUN');
    const summary = JSON.parse(el('summary').textContent), inputs = JSON.parse(el('inputs').textContent);
    const steps = JSON.parse(el('steps').textContent);
    check(summary.trust === 'native-produced' && summary.study === study && summary.currency === 'CAD' &&
      inputs.source.studyId === study && /^[0-9a-f]{64}$/.test(inputs.source.sourceBindingSHA256) &&
      /^[0-9a-f]{64}$/.test(inputs.caseSHA256) && same(inputs.declaredUnreported, missing), 'SOURCE');
    check(same(steps.map(step => [step.id, step.status]), [['route','succeeded'],['flow','succeeded'],['cost','succeeded']]) &&
      steps.every(step => /^[0-9a-f]{64}$/.test(step.artifact?.sha256) && step.receipt), 'STEPS');
    if (price !== null) check(same(summary.costPerKgAccepted, { status: 'known', value: price }), 'PRICE');
    else check(summary.costPerKgAccepted?.status === 'unknown' && summary.financiallyRankable === false &&
      summary.missing.some(reason => reason.startsWith('energy:')) && summary.missing.some(reason => reason.includes('price')), 'UNKNOWN');
    el('export').click();
    await wait(() => status() === 'Portable JSON ready in the text field.' || status().startsWith('Export rejected:'));
    check(status() === 'Portable JSON ready in the text field.', 'EXPORT');
    const project = el('package').value, doc = JSON.parse(project).revisions.at(-1).document;
    const record = doc.authoredRecords[0];
    check(record.kind === 'chain-f-native' && same(JSON.parse(doc.source.source), inputs.source) &&
      same(doc.input.inputs.case, record.case) && same(record.case.source, inputs.source) &&
      record.case.caseSHA256 === inputs.caseSHA256 && same(record.case.unreported, missing) &&
      same(record.sourceStudy, inputs.original) && same(record.effective, inputs.effective) &&
      same(record.result.results.map(node => node.artifact), steps.map(step => step.artifact)) &&
      same(record.result.outputs[0].artifact.value.cost.costPerKgAccepted, summary.costPerKgAccepted), 'EXPORT_BINDING');
    const projectSHA256 = await digest(project);
    el('reopen').click();
    await wait(() => status() === 'Integrity checked. Imported evidence remains untrusted.' || status().startsWith('Package rejected:'));
    check(status() === 'Integrity checked. Imported evidence remains untrusted.' &&
      JSON.parse(el('summary').textContent).trust === 'integrity-checked-untrusted' &&
      JSON.parse(el('inputs').textContent).caseSHA256 === inputs.caseSHA256, 'REOPEN');
    el('export').click();
    await wait(() => status() === 'Portable JSON ready in the text field.' || status().startsWith('Export rejected:'));
    check(await digest(el('package').value) === projectSHA256, 'REEXPORT');
    el('package').value = '{invalid';
    el('reopen').click();
    await wait(() => status().startsWith('Package rejected:') || status() === 'Integrity checked. Imported evidence remains untrusted.');
    check(status().startsWith('Package rejected:') &&
      JSON.parse(el('summary').textContent).trust === 'integrity-checked-untrusted' &&
      JSON.parse(el('inputs').textContent).caseSHA256 === inputs.caseSHA256, 'INVALID_PRESERVATION');
    cases.push({ study, unreported: missing, sourceBindingSHA256: inputs.source.sourceBindingSHA256,
      caseSHA256: inputs.caseSHA256, projectSHA256, costPerKgAccepted: summary.costPerKgAccepted,
      financiallyRankable: summary.financiallyRankable, steps: steps.map(step => step.id + ':' + step.status) });
  }
  return { ok: true, cases, invalidPreserved: true };
}
let report;
try { report = await run(); } catch (error) { report = { ok: false, code: String(error.message).slice(0, 64) }; }
await fetch('/__chain_f_fixture_result', { method: 'POST', headers: { 'Content-Type': 'application/json',
  'X-Fixture-Nonce': new URL(location.href).searchParams.get('nonce') }, body: JSON.stringify(report) });
