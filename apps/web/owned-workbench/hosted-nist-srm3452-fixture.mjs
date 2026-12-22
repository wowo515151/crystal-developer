const panel = document.getElementById('nist-srm3452-panel');
const part = name => panel.querySelector('[data-' + name + ']');
let phase = 'BOOT', checks = 0;
const check = condition => { if (!condition) throw Error('CHECK'); checks++; };
async function wait(predicate) {
  const end = performance.now() + 15000;
  while (!predicate()) { if (performance.now() > end) throw Error('TIMEOUT'); await new Promise(resolve => setTimeout(resolve, 20)); }
}
let report;
try {
  await wait(() => part('compare'));
  part('compare').click(); check(document.activeElement === part('material') && part('result').textContent === '');
  part('material').checked = true; part('material').dispatchEvent(new Event('input', { bubbles: true }));
  const rows = [];
  phase = 'CASES';
  for (const [temperature, observed, uncertainty, expected, residual] of [
    [295,117.25,null,116.25,1], [500,158.59,2,160.59,-2], [900,225.87,null,225.87,0], [333,150,null,null,null]
  ]) {
    for (const [key, value] of [['temperature',temperature],['observed',observed],['uncertainty',uncertainty]]) {
      part(key).value = value === null ? '' : String(value); part(key).dispatchEvent(new Event('input', { bubbles: true }));
    }
    part('compare').click();
    await wait(() => part('status').textContent.includes('comparison complete') || part('status').textContent.includes('knot required') || part('status').textContent.includes('unavailable'));
    const row = JSON.parse(part('result').textContent);
    check(row.inputTrust === 'caller-declared-unverified' && row.scientificAdmission === false && row.statisticalSignificance === 'not-assessed');
    check(expected === null ? row.status === 'unknown' && row.reference === null && row.residual === null :
      row.status === 'compared' && row.reference.certified === expected && row.reference.coverageFactor === 2 && Math.abs(row.residual - residual) < 1e-12);
    rows.push(row);
  }
  phase = 'CANCEL';
  part('compare').click(); part('cancel').click();
  await new Promise(resolve => setTimeout(resolve, 100));
  check(part('result').textContent === '' && part('status').textContent.includes('cancelled'));
  part('compare').click(); part('observed').value = '151'; part('observed').dispatchEvent(new Event('input', { bubbles: true }));
  await new Promise(resolve => setTimeout(resolve, 100));
  check(part('result').textContent === '' && part('status').textContent.includes('Input changed'));
  report = { ok: true, checks, rows, referenceCases: true, cancelled: true, staleSuppressed: true };
} catch { report = { ok: false, phase }; }
const nonce = new URL(location.href).searchParams.get('nonce');
await fetch('/__nist3452_result', { method: 'POST', headers: { 'content-type': 'application/json', 'x-fixture-nonce': nonce }, body: JSON.stringify(report) });
