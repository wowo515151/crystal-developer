import { inspectCafesFieldRecords } from '../apps/headless/src/cafes-field-project.mjs';
const root = document.getElementById('cafes-workbench-panel');
const el = name => root.querySelector('[data-part="' + name + '"]');
const check = value => { if (!value) throw Error('ASSERTION'); };
const wait = async predicate => {
  const deadline = Date.now() + 45000;
  while (!predicate()) { if (Date.now() > deadline) throw Error('TIMEOUT'); await new Promise(r => setTimeout(r, 20)); }
};
let phase = 'project', reads = 0;
const originalFetch = window.fetch.bind(window);
window.fetch = (...args) => {
  if (String(args[0]).includes('cafes-catalogue-assets/payloads/')) reads++;
  return originalFetch(...args);
};
const status = text => el('status').textContent.includes(text);
try {
  await wait(() => !root.hidden && el('save'));
  document.getElementById('title').value = 'CAFES bounded field study';
  document.getElementById('create').click();
  await wait(() => document.getElementById('project-state').textContent.includes('revision'));
  phase = 'load'; el('load').click(); await wait(() => el('sample').options.length === 100);
  const select = () => {
    el('sample').value = 'qm9_000003:frame-000322'; el('field').value = 'rhf-mo'; el('mo').value = '1';
    el('indices').value = '0,1'; el('sample').dispatchEvent(new Event('change'));
  };
  phase = 'stale-selection'; select(); el('inspect').click(); await wait(() => !el('save').disabled);
  el('indices').value = '1,0'; el('indices').dispatchEvent(new Event('input'));
  check(el('save').disabled && !el('result').textContent);
  phase = 'cancel'; select(); el('inspect').click(); el('cancel').click();
  await new Promise(r => setTimeout(r, 250)); check(el('save').disabled && !el('result').textContent && status('cancelled'));
  phase = 'inspect'; select(); el('inspect').click(); await wait(() => !el('save').disabled);
  const displayed = JSON.parse(el('result').textContent);
  const checkTable = (value, saved) => {
    check(!el('observation').hidden && el('identity').textContent.includes(value.sampleId) &&
      el('method').textContent.includes(saved ? 'Saved, untrusted' : 'Current display') &&
      el('quantity').textContent.includes(value.units) && el('values').rows.length === value.samples.length &&
      value.samples.every((item,i) => el('values').rows[i].cells[0].textContent === String(item.index) &&
        el('values').rows[i].cells[1].textContent === String(item.value)));
  };
  checkTable(displayed, false);
  phase = 'save'; el('save').click(); await wait(() => status('Displayed observation saved'));
  phase = 'list'; el('saved').click(); await wait(() => status('saved untrusted observations'));
  el('open').click(); await wait(() => status('Saved observation inspected'));
  const saved = JSON.parse(el('result').textContent); check(el('save').disabled);
  checkTable(saved, true);
  phase = 'export'; el('export').click(); await wait(() => status('Project package exported'));
  const packageText = el('package').value, beforeReopen = reads;
  phase = 'reopen'; el('reopen').click(); await wait(() => status('Package inspected'));
  const opened = JSON.parse(el('result').textContent), entry = opened.evidence.entries[0];
  const disclosure = opened.review;
  check(!el('review').hidden && el('history').textContent.includes(opened.projectId) &&
    el('completeness').textContent.includes('Package: incomplete') &&
    el('completeness').textContent.includes('External field payloads: 1') &&
    el('attribution').textContent.includes(entry.record.attribution.doi) &&
    el('attribution').textContent.includes(entry.record.attribution.licenseURL) &&
    el('attribution').textContent.includes(entry.record.attribution.changes));
  check(el('open').disabled && !el('selection').options.length);
  check(el('observation').hidden && !el('values').rows.length && !el('identity').textContent);
  check(opened.executed === false && opened.authority === 'none' && entry.status === 'integrity-checked-untrusted' &&
    el('save').disabled && reads === beforeReopen);
  phase = 'tamper';
  const bad = JSON.parse(JSON.stringify(entry.record)); bad.observation.samples[0].value += 1;
  const invalid = await inspectCafesFieldRecords([bad]); check(invalid.entries[0].status === 'invalid');
  el('package').value = packageText.replace(entry.record.observation.derivedCubeSHA256, '0'.repeat(64));
  el('reopen').click(); await wait(() => status('Package rejected')); check(reads === beforeReopen);
  check(el('review').hidden && !el('history').textContent && !el('attribution').textContent);
  phase = 'stale-project';
  el('saved').click(); await wait(() => !el('open').disabled);
  const draft = el('package').value;
  el('export').click(); await wait(() => status('Export ready in a separate box.'));
  check(el('package').value === draft && el('selection').options.length === 1 &&
    !el('separate-export').hidden && el('generated').readOnly && el('generated').value !== draft);
  el('inspect-generated').click(); await wait(() => status('Package inspected'));
  check(el('package').value === draft && JSON.parse(el('result').textContent).executed === false && reads === beforeReopen);
  el('saved').click(); await wait(() => !el('open').disabled);
  select(); el('inspect').click(); await wait(() => !el('save').disabled);
  document.getElementById('title').value = 'Another CAFES project'; document.getElementById('create').click();
  await wait(() => !document.getElementById('create').disabled);
  await wait(() => status('Project changed.'));
  check(el('save').disabled && el('open').disabled && !el('selection').options.length && el('package').value === draft &&
    el('separate-export').hidden && !el('generated').value &&
    !el('result').textContent && el('observation').hidden && !el('values').rows.length);
  el('saved').click(); await wait(() => status('0 saved untrusted observations'));
  check(el('open').disabled && el('save').disabled && reads === beforeReopen + 1);
  phase = 'draft';
  el('package').value = '';
  el('package').dispatchEvent(new Event('input'));
  el('export').click(); await wait(() => status('Project package exported'));
  check(!!el('package').value && el('separate-export').hidden);
  document.getElementById('title').value = 'Third field study'; document.getElementById('create').click();
  await wait(() => !document.getElementById('create').disabled && status('Project changed.'));
  check(!el('package').value && el('save').disabled && !el('generated').value);
  phase = 'typed-draft';
  el('package').value = '{"private":"unsaved"}';
  el('package').dispatchEvent(new Event('input'));
  el('export').click(); await wait(() => status('Export ready in a separate box.'));
  check(el('package').value === '{"private":"unsaved"}' && el('save').disabled && !!el('generated').value);
  await originalFetch('/__cafes-result', { method: 'POST', headers: { 'content-type': 'application/json',
    'x-fixture-nonce': new URL(location.href).searchParams.get('nonce') },
    body: JSON.stringify({ ok: true, displayed, saved, record: entry.record, opened: { executed: opened.executed, authority: opened.authority },
      cancelled: true, staleSelection: true, staleProject: true, tamperRejected: true, tableParity: true,
      clearedExport: true, preservedDraft: true, separateInspection: true, disclosure, inertReads: reads === beforeReopen + 1 }) });
} catch {
  await originalFetch('/__cafes-result', { method: 'POST', headers: { 'content-type': 'application/json',
    'x-fixture-nonce': new URL(location.href).searchParams.get('nonce') }, body: JSON.stringify({ ok: false, phase }) });
}
