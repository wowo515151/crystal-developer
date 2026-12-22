const panel = document.getElementById('mgo-eos-panel');
const part = name => panel.querySelector('[data-' + name + ']');
let phase = 'BOOT', checks = 0;
const check = condition => { if (!condition) throw Error('CHECK'); checks++; };
async function wait(predicate) {
  const end = performance.now() + 20000;
  while (!predicate()) { if (performance.now() > end) throw Error('TIMEOUT'); await new Promise(resolve => setTimeout(resolve, 20)); }
}
function select(value) { part('pressure').value = value; part('pressure').dispatchEvent(new Event('input', { bubbles: true })); }
let report;
try {
  await wait(() => part('estimate'));
  phase = 'ESTIMATES'; const rows = [];
  for (const pressure of [0, 16, 52.2]) {
    select(String(pressure)); part('estimate').click();
    await wait(() => /estimate complete|Estimate unavailable/.test(part('status').textContent));
    const row = JSON.parse(part('result').textContent);
    check(row.kind === 'periclase-bm3-isotherm-estimate' && row.pressureGPa === pressure && row.temperatureK === 300 &&
      row.density.values.density.status === 'known' && !row.scientificAdmission && !row.experimentalValidation);
    rows.push(row);
  }
  phase = 'GUARDS';
  select('16'); part('estimate').click(); part('cancel').click();
  await new Promise(resolve => setTimeout(resolve, 100));
  check(part('result').textContent === '' && part('status').textContent.includes('cancelled'));
  part('estimate').click(); select('0'); await new Promise(resolve => setTimeout(resolve, 100));
  check(part('result').textContent === '' && part('status').textContent.includes('Selection changed') ||
    part('result').textContent === '' && part('status').textContent.includes('Pressure changed'));
  select('-1'); part('estimate').click(); await wait(() => part('status').textContent.includes('Estimate unavailable'));
  check(part('result').textContent === '');
  report = { ok: true, checks, rows, cancelled: true, staleSuppressed: true };
} catch { report = { ok: false, phase }; }
const nonce = new URL(location.href).searchParams.get('nonce');
await fetch('/__mgo_eos_result', { method: 'POST', headers: { 'content-type': 'application/json', 'x-fixture-nonce': nonce }, body: JSON.stringify(report) });
