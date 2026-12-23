const root = document.getElementById('cafes-workbench-panel');
const el = name => root.querySelector('[data-part="' + name + '"]');
const wait = async predicate => {
  const deadline = Date.now() + 45000;
  while (!predicate()) { if (Date.now() > deadline) throw Error('TIMEOUT'); await new Promise(r => setTimeout(r, 20)); }
};
let phase = 'load';
try {
  await wait(() => !root.hidden && root.querySelector('[data-part="load"]'));
  el('load').click(); await wait(() => el('sample').options.length === 100);
  const results = [];
  for (const [sampleId, field, index] of [['qm9_000003:frame-000322', 'rhf-mo', 1], ['qm9_000004:frame-000234', 'ccsd-density', null]]) {
    phase = field;
    el('sample').value = sampleId; el('field').value = field; el('mo').value = String(index ?? 1);
    el('sample').dispatchEvent(new Event('change'));
    el('inspect').click(); await wait(() => el('result').textContent.length > 0);
    results.push(JSON.parse(el('result').textContent));
  }
  phase = 'cancel';
  el('sample').value = 'qm9_000003:frame-000322'; el('field').value = 'rhf-mo';
  el('sample').dispatchEvent(new Event('change')); el('inspect').click(); el('cancel').click();
  await new Promise(r => setTimeout(r, 250));
  const cancelled = el('status').textContent === 'Inspection cancelled.' && !el('result').textContent;
  phase = 'missing-fixture';
  el('sample').value = 'qm9_000251:frame-000233'; el('sample').dispatchEvent(new Event('change')); el('inspect').click();
  await wait(() => el('status').textContent === 'Selected field assets unavailable.');
  await fetch('/__cafes-result', { method: 'POST', headers: { 'content-type': 'application/json',
    'x-fixture-nonce': new URL(location.href).searchParams.get('nonce') }, body: JSON.stringify({ ok: true, results, cancelled, unavailable: true }) });
} catch {
  await fetch('/__cafes-result', { method: 'POST', headers: { 'content-type': 'application/json',
    'x-fixture-nonce': new URL(location.href).searchParams.get('nonce') }, body: JSON.stringify({ ok: false, phase }) });
}
