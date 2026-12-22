const panel = document.getElementById('snse-source-panel');
const part = name => panel.querySelector('[data-' + name + ']');
let phase = 'BOOT', checks = 0;
const check = condition => { if (!condition) throw Error('CHECK'); checks++; };
async function wait(predicate) {
  const end = performance.now() + 15000;
  while (!predicate()) { if (performance.now() > end) throw Error('TIMEOUT'); await new Promise(resolve => setTimeout(resolve, 20)); }
}
function select(name, value) { part(name).value = String(value); part(name).dispatchEvent(new Event('change', { bubbles: true })); }
let report;
try {
  await wait(() => part('compare'));
  const rows = [];
  phase = 'CASES';
  for (const source of ['nguyen', 'zhou']) {
    select('source', source);
    for (const unknown of [false, true]) {
      if (unknown) select('temperature', 9999);
      part('compare').click();
      await wait(() => /Source comparison complete|No exact source knot|unavailable/.test(part('status').textContent));
      const row = JSON.parse(part('result').textContent);
      check(row.source === source && row.scientificAdmission === false && row.thermalJoin === 'unavailable' && row.interpolation === 'none');
      check(unknown ? row.status === 'unknown' && row.calculation === null :
        row.status === 'compared' && row.calculation.powerFactor.status === 'known' && row.calculation.powerFactor.conditional === true &&
        row.calculation.zt.status === 'unknown');
      rows.push(row);
    }
  }
  phase = 'CANCEL';
  part('compare').click(); part('cancel').click();
  await new Promise(resolve => setTimeout(resolve, 100));
  check(part('result').textContent === '' && part('status').textContent.includes('cancelled'));
  part('compare').click(); select('source', 'nguyen');
  await new Promise(resolve => setTimeout(resolve, 100));
  check(part('result').textContent === '' && part('status').textContent.includes('Source changed'));
  report = { ok: true, checks, rows, cancelled: true, staleSuppressed: true };
} catch { report = { ok: false, phase }; }
const nonce = new URL(location.href).searchParams.get('nonce');
await fetch('/__snse_result', { method: 'POST', headers: { 'content-type': 'application/json', 'x-fixture-nonce': nonce }, body: JSON.stringify(report) });
