const panel = document.getElementById('nist-srm3452-calibration-panel');
const part = name => panel.querySelector('[data-' + name + ']');
let phase = 'BOOT', checks = 0;
const check = condition => { if (!condition) throw Error('CHECK'); checks++; };
async function wait(predicate) {
  const end = performance.now() + 15000;
  while (!predicate()) { if (performance.now() > end) throw Error('TIMEOUT'); await new Promise(resolve => setTimeout(resolve, 20)); }
}
function input(name, value) {
  part(name).value = value === null ? '' : String(value);
  part(name).dispatchEvent(new Event('input', { bubbles: true }));
}
let report;
try {
  await wait(() => part('compare'));
  part('compare').click();
  check(document.activeElement === part('material') && part('result').textContent === '');
  part('material').checked = true; part('material').dispatchEvent(new Event('input', { bubbles: true }));
  const rows = [];
  phase = 'CASES';
  for (const [temperature, observed, uncertainty, expected] of [
    [295,116.25,null,'compared'], [400,140,2,'compared'], [625,185,null,'compared'],
    [900,225.87,null,'compared'], [294,-20,null,'unknown'], [901,220,null,'unknown']
  ]) {
    input('temperature', temperature); input('observed', observed); input('uncertainty', uncertainty);
    part('compare').click();
    await wait(() => /comparison complete|Outside certificate fit range|unavailable/.test(part('status').textContent));
    const row = JSON.parse(part('result').textContent);
    check(row.status === expected && row.inputTrust === 'caller-declared-unverified' &&
      row.specimenIdentity === 'unverified' && row.scientificAdmission === false && row.statisticalSignificance === 'not-assessed');
    if (expected === 'unknown') check(row.reference === null && row.residual === null);
    else {
      check(row.reference.uncertainty.coverageFactor === 2 && row.reference.uncertainty.kind === 'source-nearby-expanded-approximation' &&
        Math.abs(row.residual - (observed - row.reference.seebeck)) < 1e-12);
      if (temperature === 295) check(row.reference.uncertainty.sourceKnot.certified === 116.25 && row.reference.uncertainty.value === 3.63);
      if (temperature === 625) check(row.reference.uncertainty.sourceKnot.temperatureK === 600);
      if (temperature === 900) check(row.reference.uncertainty.sourceKnot.certified === 225.87);
    }
    rows.push(row);
  }
  phase = 'CANCEL';
  part('compare').click(); part('cancel').click();
  await new Promise(resolve => setTimeout(resolve, 100));
  check(part('result').textContent === '' && part('status').textContent.includes('cancelled'));
  part('compare').click(); input('observed', -200);
  await new Promise(resolve => setTimeout(resolve, 100));
  check(part('result').textContent === '' && part('status').textContent.includes('Input changed'));
  report = { ok: true, checks, rows, cancelled: true, staleSuppressed: true };
} catch { report = { ok: false, phase }; }
const nonce = new URL(location.href).searchParams.get('nonce');
await fetch('/__nist3452_calibration_result', { method: 'POST', headers: { 'content-type': 'application/json', 'x-fixture-nonce': nonce }, body: JSON.stringify(report) });
