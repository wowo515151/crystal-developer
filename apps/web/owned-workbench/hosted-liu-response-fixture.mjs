const panel = document.getElementById('liu-response-panel');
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
  const rows = [];
  phase = 'CASES';
  for (const [point, reported] of [[620,0.38],[970,0.34],[800,null]]) {
    part('point').value = String(point); part('point').dispatchEvent(new Event('change', { bubbles: true }));
    part('compare').click();
    await wait(() => part('status').textContent.includes('comparison complete') || part('status').textContent.includes('No reported pair') || part('status').textContent.includes('unavailable'));
    const row = JSON.parse(part('result').textContent);
    check(row.biasV === -2 && row.unmatchedNoiseBiasV === -1 && row.noiseJoin === 'unavailable-bias-mismatch');
    check(row.context.temperatureK === null && row.context.orientation === null && row.experimentalUncertainty === null && row.scientificAdmission === false);
    check(reported === null ? row.status === 'unknown' && row.comparison === null :
      row.status === 'compared' && row.comparison.responsivityAW === reported && row.comparison.displayAgreement === true);
    rows.push(row);
  }
  phase = 'CANCEL';
  part('compare').click(); part('cancel').click();
  await new Promise(resolve => setTimeout(resolve, 100));
  check(part('result').textContent === '' && part('status').textContent.includes('cancelled'));
  part('compare').click(); part('point').value = '620'; part('point').dispatchEvent(new Event('change', { bubbles: true }));
  await new Promise(resolve => setTimeout(resolve, 100));
  check(part('result').textContent === '' && part('status').textContent.includes('Selection changed'));
  phase = 'INDEPENDENT_CANCEL';
  const originalFetch = globalThis.fetch;
  let started = 0, aborted = 0;
  globalThis.fetch = (url, options = {}) => {
    const target = new URL(typeof url === 'string' ? url : url.url, location.href);
    if (target.origin === location.origin) return originalFetch(url, options);
    if (!['pubchem.ncbi.nlm.nih.gov', 'www.crystallography.net'].includes(target.hostname)) throw Error('UNEXPECTED_ORIGIN');
    started++;
    return new Promise((resolve, reject) => {
      const stop = () => { aborted++; reject(new DOMException('Cancelled', 'AbortError')); };
      if (options.signal?.aborted) stop();
      else options.signal?.addEventListener('abort', stop, { once: true });
    });
  };
  try {
    for (const [query, search, cancel, value] of [
      ['molecule-query','molecule-search','cancel-molecule','water'],
      ['cod-query','cod-search','cancel-cod','Si']
    ]) {
      const el = id => document.getElementById(id), before = started, stopped = aborted;
      check(el(cancel).disabled);
      el(query).value = value; el(query).dispatchEvent(new Event('input', { bubbles: true }));
      el(search).click();
      await wait(() => started > before || !el(search).disabled);
      check(started > before && !el(cancel).disabled);
      el(cancel).click();
      await wait(() => !el(search).disabled && el(cancel).disabled);
      check(aborted > stopped && el(cancel).disabled);
    }
  } finally { globalThis.fetch = originalFetch; }
  report = { ok: true, checks, rows, cancelled: true, staleSuppressed: true, independentCancel: true };
} catch { report = { ok: false, phase }; }
const nonce = new URL(location.href).searchParams.get('nonce');
await fetch('/__liu_result', { method: 'POST', headers: { 'content-type': 'application/json', 'x-fixture-nonce': nonce }, body: JSON.stringify(report) });
