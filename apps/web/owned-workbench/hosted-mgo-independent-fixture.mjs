let phase = 'BOOT', report;
async function wait(test) {
  const until = performance.now() + 15000;
  while (!test()) { if (performance.now() > until) throw Error(); await new Promise(r => setTimeout(r, 20)); }
}
try {
  const panel = document.getElementById('mgo-independent-panel'), el = k => panel?.querySelector('[data-' + k + ']');
  await wait(() => el('run'));
  phase = 'COMPARE'; el('run').click();
  await wait(() => /Comparison complete|Comparison unavailable/.test(el('status').textContent));
  const value = JSON.parse(el('result').textContent), a = value.accounting;
  if (a.attempted !== 18 || a.eligible !== 7 || a.succeeded + a.failed !== 7 || a.excluded !== 11 ||
      value.scientificAdmission || value.independentAbsolutePressureValidation) throw Error();
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value)));
  const sha = Array.from(new Uint8Array(digest), v => v.toString(16).padStart(2, '0')).join('');
  phase = 'CANCEL'; el('run').click(); el('cancel').click();
  await new Promise(r => setTimeout(r, 50));
  if (el('result').textContent || !el('status').textContent.includes('cancelled')) throw Error();
  report = { ok: true, sha, checks: 2 };
} catch { report = { ok: false, phase }; }
const nonce = new URL(location.href).searchParams.get('nonce');
await fetch('/__mgo_independent_result', { method: 'POST', headers: { 'content-type': 'application/json', 'x-fixture-nonce': nonce }, body: JSON.stringify(report) });
