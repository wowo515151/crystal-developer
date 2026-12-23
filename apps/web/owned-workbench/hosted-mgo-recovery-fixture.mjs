const el = id => document.getElementById(id);
const check = (value, code) => { if (!value) throw Error(code); };
async function wait(predicate) {
  const end = performance.now() + 30000;
  while (!predicate()) {
    if (performance.now() > end) throw Error('TIMEOUT_' + phase);
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}
let phase = 'BOOT', report;
try {
  // The workbench entry has top-level asynchronous initialization.
  await import('./entry.mjs');
  phase = 'CREATE';
  el('title').value = 'MgO recovery qualification';
  el('create').click();
  await wait(() => el('project-state').textContent.includes('indexeddb') && el('project-id').value.startsWith('project:'));
  phase = 'ROUTE';
  el('route').value = 'dolomite'; el('route').dispatchEvent(new Event('change'));
  el('save-route').click();
  await wait(() => el('references').textContent.includes('10.2298/JMMB220406005B') &&
    !el('save-route').disabled);
  const mass = el('mgo-recovery-mass'), reason = el('mgo-recovery-reason'), calculate = el('mgo-recovery-calculate');
  const output = el('mgo-recovery-result'), status = el('mgo-recovery-status');
  const input = (field, value) => { field.value = value; field.dispatchEvent(new Event('input', { bubbles: true })); };
  phase = 'CALCULATE';
  input(mass, '100'); input(reason, 'Illustrative constituent mass only'); calculate.click();
  await wait(() => status.textContent.includes('complete') || status.textContent.includes('unavailable'));
  check(output.dataset.result && output.textContent.includes('97.2 kg') &&
    output.textContent.includes('CC BY-SA 4.0'), 'RESULT');
  const result = JSON.parse(output.dataset.result);
  phase = 'STALE';
  calculate.click(); input(mass, '101');
  await new Promise(resolve => setTimeout(resolve, 150));
  check(!output.dataset.result && !output.textContent, 'STALE');
  phase = 'WRONG_ROUTE';
  el('route').value = 'batch'; el('route').dispatchEvent(new Event('change')); calculate.click();
  await wait(() => status.textContent.includes('unavailable'));
  check(!output.dataset.result, 'ROUTE');
  phase = 'INVALID';
  el('route').value = 'dolomite'; el('route').dispatchEvent(new Event('change'));
  input(mass, '-1'); calculate.click();
  await wait(() => status.textContent.includes('unavailable'));
  check(!output.dataset.result, 'INVALID');
  phase = 'PROJECT';
  input(mass, '100'); calculate.click();
  await wait(() => !!output.dataset.result);
  const previous = el('project-id').value;
  el('title').value = 'MgO recovery second project'; el('create').click();
  await wait(() => el('project-id').value !== previous && el('project-state').textContent.includes('indexeddb'));
  check(!output.dataset.result && !output.textContent, 'PROJECT_CLEAR');
  report = { ok: true, result, staleSuppressed: true, wrongRouteRejected: true, invalidRejected: true, projectCleared: true };
} catch (error) {
  const phases = ['BOOT', 'CREATE', 'ROUTE', 'CALCULATE', 'STALE', 'WRONG_ROUTE', 'INVALID', 'PROJECT'];
  const codes = ['RESULT', 'STALE', 'ROUTE', 'INVALID', 'PROJECT_CLEAR'];
  const code = error?.message === 'TIMEOUT_' + phase ? 'TIMEOUT' :
    codes.includes(error?.message) ? error.message : 'UNCLASSIFIED';
  report = { ok: false, phase: phases.includes(phase) ? phase : 'UNKNOWN', code };
}
await fetch('/__mgo_recovery_result', { method: 'POST', headers: { 'content-type': 'application/json',
  'x-fixture-nonce': new URL(location.href).searchParams.get('nonce') }, body: JSON.stringify(report) });
