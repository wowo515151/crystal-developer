let phase = 'BOOT', checks = 0;
const check = condition => { if (!condition) throw Error('CHECK'); ++checks; };
async function wait(test) {
  const until = performance.now() + 15000;
  while (!test()) { if (performance.now() > until) throw Error('TIMEOUT'); await new Promise(r => setTimeout(r, 15)); }
}
let report;
try {
  const panel = document.getElementById('munro-ceramic-panel'), el = k => panel?.querySelector('[data-' + k + ']');
  await wait(() => el('estimate'));
  const rows = [];
  for (const [material, temperatureC, porosity] of [['alumina',0,0],['alumina',100,0.1],['alumina',1000,0.9],
      ['spinel',0,0],['spinel',800,0.2],['spinel',1200,0.38]]) {
    phase = 'FIT';
    for (const [key,value] of [['material',material],['temperature',temperatureC],['porosity',porosity]]) {
      el(key).value = String(value); el(key).dispatchEvent(new Event('input', { bubbles: true }));
    }
    el('estimate').click(); await wait(() => el('status').textContent.startsWith('Fit evaluated.'));
    const row = JSON.parse(el('result').textContent);
    check(row.material === material && row.temperatureC === temperatureC && row.porosity === porosity &&
      !row.scientificAdmission && !row.experimentalValidation && row.density === 'not-predicted' && row.strength === 'not-predicted');
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(row)));
    rows.push(Array.from(new Uint8Array(digest), v => v.toString(16).padStart(2,'0')).join(''));
  }
  phase = 'GUARDS';
  el('porosity').value = '0.5'; el('porosity').dispatchEvent(new Event('input', { bubbles:true }));
  el('estimate').click(); await wait(() => el('status').textContent.includes('unavailable'));
  check(el('result').textContent === '');
  el('porosity').value = '0.2'; el('porosity').dispatchEvent(new Event('input', { bubbles:true }));
  el('estimate').click(); el('cancel').click(); await new Promise(r => setTimeout(r,30));
  check(el('result').textContent === '' && el('status').textContent.includes('cancelled'));
  el('estimate').click(); el('temperature').value = '400'; el('temperature').dispatchEvent(new Event('input', { bubbles:true }));
  await new Promise(r => setTimeout(r,30)); check(el('result').textContent === '' && el('status').textContent.includes('changed'));
  report = { ok:true, checks, rows };
} catch { report = { ok:false, phase }; }
const nonce = new URL(location.href).searchParams.get('nonce');
await fetch('/__munro_ceramic_result', { method:'POST', headers:{'content-type':'application/json','x-fixture-nonce':nonce}, body:JSON.stringify(report) });
