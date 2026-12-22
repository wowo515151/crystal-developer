const panel = document.getElementById('silicon-directional-panel');
const part = name => panel.querySelector('[data-' + name + ']');
let phase = 'BOOT', checks = 0;
const check = condition => { if (!condition) throw Error('CHECK'); checks++; };
async function wait(predicate) {
  const end = performance.now() + 20000;
  while (!predicate()) { if (performance.now() > end) throw Error('TIMEOUT'); await new Promise(resolve => setTimeout(resolve, 20)); }
}
function direction(value) {
  part('direction').value = value;
  part('direction').dispatchEvent(new Event('input', { bubbles: true }));
}
let report;
try {
  await wait(() => part('predict'));
  const rows = [];
  phase = 'DIRECTIONS';
  for (const [input, rounded] of [['1,0,0',130],['1,1,0',169],['1,1,1',188],['3,1,1',152],
    ['2,1,0',null],['-1,2,0',null],['4,2,0',null]]) {
    direction(input); part('predict').click();
    await wait(() => /prediction complete|Prediction unavailable/.test(part('status').textContent));
    const row = JSON.parse(part('result').textContent);
    check(row.kind === 'source-bound-silicon-directional-prediction' && row.temperatureK === null &&
      row.specimenIdentity === 'unknown' && row.scientificAdmission === false && row.experimentalValidation === false &&
      row.prediction.input.direction.join(',') === input && row.prediction.youngPa > 0);
    if (rounded !== null) check(Math.abs(row.prediction.youngPa / 1e9 - rounded) <= 0.500000001);
    rows.push(row);
  }
  const base = rows[4].prediction.youngPa;
  check(Math.abs(rows[5].prediction.youngPa / base - 1) < 1e-12 &&
    Math.abs(rows[6].prediction.youngPa / base - 1) < 1e-12);
  phase = 'GUARDS';
  direction('0,0,0'); part('predict').click();
  await wait(() => part('status').textContent.includes('Prediction unavailable'));
  check(part('result').textContent === '');
  direction('1,0,0'); part('predict').click(); part('cancel').click();
  await new Promise(resolve => setTimeout(resolve, 100));
  check(part('result').textContent === '' && part('status').textContent.includes('cancelled'));
  part('predict').click(); direction('2,1,0');
  await new Promise(resolve => setTimeout(resolve, 100));
  check(part('result').textContent === '' && part('status').textContent.includes('Direction changed'));
  report = { ok: true, checks, rows, cancelled: true, staleSuppressed: true };
} catch { report = { ok: false, phase }; }
const nonce = new URL(location.href).searchParams.get('nonce');
await fetch('/__silicon_directional_result', { method: 'POST', headers: { 'content-type': 'application/json', 'x-fixture-nonce': nonce }, body: JSON.stringify(report) });
