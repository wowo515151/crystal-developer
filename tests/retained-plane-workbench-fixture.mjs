const root = document.getElementById('retained-plane-panel');
const el = p => root.querySelector('[data-part="' + p + '"]');
const wait = async f => {
  const deadline = Date.now() + 40000;
  while (!f()) { if (Date.now() > deadline) throw Error('TIMEOUT'); await new Promise(r => setTimeout(r, 20)); }
};
let phase = 'project';
async function report(value) {
  await fetch('/__plane-result', { method: 'POST', headers: { 'content-type': 'application/json',
    'x-fixture-nonce': new URL(location.href).searchParams.get('nonce') }, body: JSON.stringify(value) });
}
try {
  // The entry registers project actions after its top-level initialization.
  await import('../apps/web/owned-workbench/entry.mjs');
  await wait(() => document.getElementById('create'));
  document.getElementById('title').value = 'Authored retained plane fixture';
  document.getElementById('create').click();
  await wait(() => document.getElementById('project-state').textContent.includes('revision'));
  phase = 'load';
  const beforeLoad = el('status').textContent;
  el('load').click();
  await wait(() => el('structure').options.length === 29 || el('status').textContent !== beforeLoad);
  if (el('structure').options.length !== 29) throw Error('LOAD_UNAVAILABLE');
  const choose = name => {
    const option = [...el('structure').options].find(o => o.textContent === name);
    if (!option) throw Error('SELECTION');
    el('structure').value = option.value; el('structure').dispatchEvent(new Event('input'));
  };
  phase = 'check'; choose('JVASP-104'); el('k').value = '1'; el('h').value = '0';
  el('check').click(); await wait(() => !el('run').disabled);
  if (el('result').textContent) throw Error('AUTO_RUN');
  phase = 'run'; el('run').click(); await wait(() => el('result').textContent.length > 0);
  const result = JSON.parse(el('result').textContent);
  phase = 'unsupported'; choose('JVASP-42723'); el('check').click();
  await wait(() => el('status').textContent.includes('12 sites'));
  const unsupported = el('run').disabled && !el('result').textContent;
  phase = 'cancel'; choose('JVASP-104'); el('check').click(); el('cancel').click();
  await new Promise(r => setTimeout(r, 100));
  const cancelled = el('status').textContent === 'Operation cancelled.' && el('run').disabled && !el('result').textContent;
  phase = 'stale'; el('check').click(); choose('JVASP-101');
  await new Promise(r => setTimeout(r, 100));
  const stale = el('run').disabled && !el('preview').textContent && !el('result').textContent;
  phase = 'save';
  const saveSuppressed = el('save').disabled;
  choose('JVASP-104'); el('check').click(); await wait(() => !el('run').disabled);
  el('run').click(); await wait(() => !!el('result').textContent);
  const displayed = JSON.parse(el('result').textContent);
  el('save').click(); await wait(() => el('status').textContent.startsWith('Retained study saved'));
  const projectId = document.getElementById('project-id').value;
  phase = 'read';
  el('read').click(); await wait(() => !!el('records').textContent);
  const saved = JSON.parse(el('records').textContent);
  phase = 'export';
  el('export').click(); await wait(() => !!el('package').value);
  const packageText = el('package').value;
  el('inspect').click(); await wait(() => !!el('inspection').textContent);
  const inspected = JSON.parse(el('inspection').textContent);
  phase = 'tamper';
  const tampered = packageText.replace('retained-jarvis-plane-study@1', 'retained-jarvis-plane-study@2');
  if (tampered === packageText) throw Error('TAMPER_FIXTURE');
  el('package').value = tampered; el('package').dispatchEvent(new Event('input'));
  el('inspect').click(); await wait(() => !!el('inspection').textContent);
  const tamperRejected = !el('inspection').textContent.includes('"executed": false');
  phase = 'reopen';
  document.getElementById('project-id').value = projectId;
  document.getElementById('open').click();
  await wait(() => document.getElementById('status').textContent === 'Completed.');
  el('read').click(); await wait(() => !!el('records').textContent);
  const reopened = JSON.parse(el('records').textContent);
  await report({ ok: true, result, displayed, unsupported, cancelled, stale, saveSuppressed,
    saved, inspected, reopened, tamperRejected });
} catch (error) { await report({ ok: false, phase, code: error?.message === 'LOAD_UNAVAILABLE' ? 'LOAD_UNAVAILABLE' : 'UNCLASSIFIED' }); }
