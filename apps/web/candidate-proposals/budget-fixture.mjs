import { mountCandidateProposals } from '/apps/web/candidate-proposals/view.mjs';
const nonce = new URL(location.href).searchParams.get('nonce');
let checks = 0, phase = 'MOUNT';
const check = (ok, code) => { if (!ok) throw Error(code); checks++; };
const deferred = () => {
  let resolve, reject;
  const promise = new Promise((a, b) => { resolve = a; reject = b; });
  return { promise, resolve, reject };
};
const tick = async () => { await Promise.resolve(); await Promise.resolve(); };
const area = document.createElement('section'); document.body.append(area);
let inspection, generation, exported, loaded, signal, calls = 0;
const choices = [1, 2].map(n => ({ parentId: 'authored:' + n, policyId: 'policy:' + n,
  label: 'Authored UI choice ' + n, limits: { maxCandidates: 2, maxTuples: 4, maxSiteVisits: 8 } }));
const client = {
  choices: async () => { calls++; return loaded ? loaded.promise : choices; },
  run: (_selection, s) => { calls++; signal = s; generation = deferred(); return generation.promise; },
  screen: () => { throw Error('UNEXPECTED_SCREEN'); },
  terminal: () => { throw Error('UNEXPECTED_TERMINAL'); },
  canSaveTerminal: () => false,
  inspectTerminal: () => { calls++; inspection = deferred(); return inspection.promise; },
  exportTerminal: () => { calls++; exported = deferred(); return exported.promise; },
  saveTerminal: () => { throw Error('UNEXPECTED_SAVE'); }
};
let report;
try {
  const view = mountCandidateProposals(area, client);
  const el = name => area.querySelector('[data-' + name + ']');
  const status = el('status'), result = el('result'), packageText = el('package');
  el('load').click(); await tick();
  check(el('selection').options.length === 2 && !el('start').disabled, 'LOAD');
  phase = 'BUDGET';
  for (const [name, button, bad] of [['candidates','start',''], ['tuples','screen','1.5'], ['visits','terminal','9']]) {
    const field = el(name), original = field.value, message = el(name + '-error');
    field.value = bad; field.dispatchEvent(new Event('input'));
    el(button).focus(); el(button).click(); await tick();
    check(calls === 1 && document.activeElement === field && field.getAttribute('aria-invalid') === 'true'
      && field.getAttribute('aria-describedby') === message.id && !!message.textContent, 'INVALID_' + name);
    field.value = original; field.dispatchEvent(new Event('input'));
    check(!field.hasAttribute('aria-invalid') && !message.textContent, 'CLEAR_' + name);
  }
  phase = 'SUPERSEDE';
  el('inspect').click();
  const older = inspection;
  el('start').click();
  generation.resolve({ fixture: 'authored UI callback only', batch: { candidates: [] } });
  await tick();
  const fresh = result.textContent, freshStatus = status.textContent;
  check(fresh.includes('authored UI callback only') && freshStatus.includes('Hypothetical'), 'ACTIVE_RESULT');
  older.resolve({ fixture: 'older inert inspection' }); await tick();
  check(result.textContent === fresh && status.textContent === freshStatus, 'OLDER_INSPECT_SUPPRESSED');
  phase = 'SELECTION';
  el('inspect').click(); const selected = inspection;
  el('selection').selectedIndex = 1; el('selection').dispatchEvent(new Event('change'));
  const selectionStatus = status.textContent;
  selected.resolve({ fixture: 'stale selection' }); await tick();
  check(!result.textContent && status.textContent === selectionStatus, 'SELECTION_SUPPRESSED');
  phase = 'CANCEL';
  el('start').click(); const cancelled = generation;
  el('cancel').click();
  check(signal.aborted && status.textContent.includes('Cancellation requested'), 'CANCEL_SIGNAL');
  cancelled.resolve({ batch: { candidates: [] } }); await tick();
  check(!result.textContent && status.textContent.includes('Cancellation requested') && !el('start').disabled, 'CANCEL_SUPPRESSED');
  phase = 'ACTIVE';
  el('inspect').click(); inspection.resolve({ fixture: 'active inert inspection' }); await tick();
  check(result.textContent.includes('active inert inspection') && status.textContent.includes('untrusted'), 'ACTIVE_INSPECT');
  el('export').click(); exported.resolve('authored inert package text'); await tick();
  check(packageText.value === 'authored inert package text', 'ACTIVE_EXPORT');
  phase = 'PROJECT';
  el('export').click(); const oldExport = exported; view.invalidate();
  const projectStatus = status.textContent;
  oldExport.resolve('stale package'); await tick();
  check(!packageText.value && status.textContent === projectStatus, 'PROJECT_EXPORT_SUPPRESSED');
  phase = 'DISPOSE';
  el('inspect').click(); const pending = inspection, oldInspect = el('inspect'), oldStatus = status.textContent;
  view.dispose(); const before = calls;
  oldInspect.dispatchEvent(new MouseEvent('click'));
  pending.resolve({ fixture: 'after disposal' }); await tick();
  check(calls === before && status.textContent === oldStatus && !area.children.length, 'DISPOSED');
  area.remove();
  report = { ok: true, checks, authoredOnly: true, issuedAuthority: false, lifecycle: true, budgetFeedback: true };
} catch (error) { report = { ok: false, phase, code: String(error.message).slice(0, 64), checks }; }
await fetch('/__candidate_budget_result', { method: 'POST', headers: {
  'Content-Type': 'application/json', 'X-Fixture-Nonce': nonce }, body: JSON.stringify(report) });
