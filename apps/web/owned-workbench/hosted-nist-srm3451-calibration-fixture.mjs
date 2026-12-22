const panel = document.getElementById('nist-srm3451-calibration-panel');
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
    [295,-229.03,null,'compared'], [240.52,-190,2,'compared'], [390,-210,null,'compared'],
    [10.09,-20.83,null,'compared'], [9,-20,null,'unknown'], [391,-208.17,null,'unknown']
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
      if (temperature === 295) check(row.reference.seebeck === -230.03 && Math.abs(row.residual - 1) < 1e-12);
      if (temperature === 240.52) check(row.reference.uncertainty.sourceKnot.rowFlags.includes('PRINTED_UNCERTAINTY_INCONSISTENCY'));
      if (temperature === 390) check(row.reference.uncertainty.sourceKnot.rowFlags.includes('OUTSIDE_NOMINAL_TITLE_RANGE'));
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
await fetch('/__nist3451_calibration_result', { method: 'POST', headers: { 'content-type': 'application/json', 'x-fixture-nonce': nonce }, body: JSON.stringify(report) });
