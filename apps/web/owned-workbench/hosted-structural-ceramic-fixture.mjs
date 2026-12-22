import { ceramicCase } from './hosted-structural-ceramic-cases.mjs';
let phase = 'BOOT', checks = 0;
const check = condition => { if (!condition) throw Error('CHECK'); ++checks; };
async function wait(test) {
  const end = performance.now() + 15000;
  while (!test()) { if (performance.now() > end) throw Error('TIMEOUT'); await new Promise(r => setTimeout(r, 15)); }
}
let report;
try {
  const panel = document.getElementById('structural-ceramic-panel');
  const el = key => panel?.querySelector('[data-' + key + ']');
  await wait(() => el('assess'));
  const rows = [];
  for (const name of ['pass','fail','crossing','missing','wrong-property','wrong-form','wrong-subject','unreviewed','unknown-bounds']) {
    phase = 'SCREEN';
    el('request').value = JSON.stringify(ceramicCase(name)); el('request').dispatchEvent(new Event('input', { bubbles: true }));
    el('assess').click();
    await wait(() => el('status').textContent.startsWith('Conditional screen:'));
    const row = JSON.parse(el('result').textContent);
    check(row.qualification === false && row.evidence === 'conditional-declared-inputs-unverified');
    check(row.status === (name === 'pass' ? 'pass' : name === 'fail' ? 'fail' : 'unknown'));
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(row)));
    rows.push(Array.from(new Uint8Array(digest), v => v.toString(16).padStart(2, '0')).join(''));
  }
  phase = 'GUARDS';
  el('request').value = '{'; el('request').dispatchEvent(new Event('input', { bubbles: true })); el('assess').click();
  await wait(() => el('status').textContent.includes('rejected'));
  check(el('result').textContent === '');
  el('request').value = JSON.stringify(ceramicCase()); el('request').dispatchEvent(new Event('input', { bubbles: true }));
  el('assess').click(); el('cancel').click();
  await new Promise(r => setTimeout(r, 30));
  check(el('result').textContent === '' && el('status').textContent.includes('cancelled'));
  report = { ok: true, checks, rows };
} catch { report = { ok: false, phase }; }
const nonce = new URL(location.href).searchParams.get('nonce');
await fetch('/__structural_ceramic_result', { method: 'POST', headers: { 'content-type': 'application/json', 'x-fixture-nonce': nonce }, body: JSON.stringify(report) });
