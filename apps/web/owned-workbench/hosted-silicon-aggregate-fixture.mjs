const panel = document.getElementById('silicon-aggregate-panel');
const part = name => panel.querySelector('[data-' + name + ']');
let phase = 'BOOT', checks = 0;
const check = condition => { if (!condition) throw Error('CHECK'); checks++; };
async function wait(predicate) {
  const end = performance.now() + 20000;
  while (!predicate()) { if (performance.now() > end) throw Error('TIMEOUT'); await new Promise(resolve => setTimeout(resolve, 20)); }
}
function select(value) {
  part('averaging').value = value;
  part('averaging').dispatchEvent(new Event('change', { bubbles: true }));
}
let report;
try {
  await wait(() => part('estimate'));
  phase = 'ESTIMATES';
  const rows = [];
  for (const averaging of ['voigt','reuss','hill']) {
    select(averaging); part('estimate').click();
    await wait(() => /estimate complete|Estimate unavailable/.test(part('status').textContent));
    const row = JSON.parse(part('result').textContent);
    check(row.kind === 'source-bound-silicon-aggregate-estimate' && row.averaging === averaging &&
      row.temperatureK === null && row.specimenIdentity === 'unknown' && !row.scientificAdmission &&
      !row.experimentalValidation && row.derived.values.youngModulus.status === 'known');
    rows.push(row);
  }
  phase = 'GUARDS';
  part('estimate').click(); part('cancel').click();
  await new Promise(resolve => setTimeout(resolve, 100));
  check(part('result').textContent === '' && part('status').textContent.includes('cancelled'));
  part('estimate').click(); select('voigt');
  await new Promise(resolve => setTimeout(resolve, 100));
  check(part('result').textContent === '' && part('status').textContent.includes('Selection changed'));
  report = { ok: true, checks, rows, cancelled: true, staleSuppressed: true };
} catch { report = { ok: false, phase }; }
const nonce = new URL(location.href).searchParams.get('nonce');
await fetch('/__silicon_aggregate_result', { method: 'POST', headers: { 'content-type': 'application/json', 'x-fixture-nonce': nonce }, body: JSON.stringify(report) });
