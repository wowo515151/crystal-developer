const panel = document.getElementById('silicon-am0-finite-panel');
const part = name => panel.querySelector('[data-' + name + ']');
let phase = 'BOOT', checks = 0;
const check = condition => { if (!condition) throw Error('CHECK'); checks++; };
async function wait(predicate) {
  const end = performance.now() + 30000;
  while (!predicate()) { if (performance.now() > end) throw Error('TIMEOUT'); await new Promise(resolve => setTimeout(resolve, 20)); }
}
let report;
try {
  await wait(() => part('run'));
  const rows = [];
  phase = 'CASES';
  for (const thickness of [0.0001, 0.0002]) {
    part('thickness').value = String(thickness);
    part('thickness').dispatchEvent(new Event('input', { bubbles: true }));
    part('run').click();
    await wait(() => /Finite-band screen complete|unavailable/.test(part('status').textContent));
    const row = JSON.parse(part('result').textContent);
    check(row.result.status === 'calculated-finite-band' && row.result.scenario.thicknessM === thickness &&
      row.scientificAdmission === false && row.experimentalValidation === false && row.fullSpectrumEfficiency === false);
    check(row.result.efficiencyFraction > 0 && row.result.efficiencyFraction < 1 &&
      row.result.coverage.absorptionSolar === 'full' && row.result.coverage.absorptionThermal === 'full' &&
      row.result.thermalTruncation.infiniteBandEquivalent === false);
    rows.push(row);
  }
  check(rows[1].result.efficiencyFraction > rows[0].result.efficiencyFraction);
  phase = 'CANCEL';
  part('run').click(); part('cancel').click();
  await new Promise(resolve => setTimeout(resolve, 100));
  check(part('result').textContent === '' && part('status').textContent.includes('cancelled'));
  part('run').click(); part('thickness').value = '0.0003';
  part('thickness').dispatchEvent(new Event('input', { bubbles: true }));
  await new Promise(resolve => setTimeout(resolve, 100));
  check(part('result').textContent === '' && part('status').textContent.includes('Input changed'));
  report = { ok: true, checks, rows, cancelled: true, staleSuppressed: true };
} catch { report = { ok: false, phase }; }
const nonce = new URL(location.href).searchParams.get('nonce');
await fetch('/__silicon_am0_finite_result', { method: 'POST', headers: { 'content-type': 'application/json', 'x-fixture-nonce': nonce }, body: JSON.stringify(report) });
