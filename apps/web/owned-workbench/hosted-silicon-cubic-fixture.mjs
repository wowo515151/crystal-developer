const panel = document.getElementById('silicon-cubic-panel');
const part = name => panel.querySelector('[data-' + name + ']');
let phase = 'BOOT', checks = 0;
const check = condition => { if (!condition) throw Error('CHECK'); checks++; };
async function wait(predicate) {
  const end = performance.now() + 15000;
  while (!predicate()) {
    if (performance.now() > end) throw Error('TIMEOUT');
    await new Promise(resolve => setTimeout(resolve, 20));
  }
}
let report;
try {
  await wait(() => part('inspect'));
  phase = 'DIRECTIONS';
  const rows = [];
  for (const direction of ['100','110','111','311']) {
    part('direction').value = direction;
    part('direction').dispatchEvent(new Event('change', { bubbles: true }));
    part('inspect').focus(); check(document.activeElement === part('inspect'));
    part('inspect').click();
    await wait(() => part('status').textContent.includes('comparison complete') || part('status').textContent.includes('unavailable'));
    check(part('status').textContent.includes('comparison complete'));
    const row = JSON.parse(part('result').textContent);
    check(row.direction === direction && row.scientificAdmission === false && row.experimentalValidation === false &&
      row.source.temperatureK === null && row.result.derived.input.source.temperatureK === null);
    rows.push(row);
  }
  phase = 'STALE';
  part('inspect').click();
  part('direction').value = '100';
  part('direction').dispatchEvent(new Event('change', { bubbles: true }));
  await new Promise(resolve => setTimeout(resolve, 100));
  check(part('result').textContent === '' && part('status').textContent.includes('Selection changed') && part('cancel').disabled);
  phase = 'CANCEL';
  part('inspect').click(); part('cancel').click();
  await new Promise(resolve => setTimeout(resolve, 100));
  check(part('result').textContent === '' && part('status').textContent.includes('cancelled'));
  report = { ok: true, checks, rows, staleSuppressed: true, cancelled: true };
} catch { report = { ok: false, phase }; }
const nonce = new URL(location.href).searchParams.get('nonce');
await fetch('/__silicon_cubic_result', { method: 'POST', headers: { 'content-type': 'application/json', 'x-fixture-nonce': nonce }, body: JSON.stringify(report) });
