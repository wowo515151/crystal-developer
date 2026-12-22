let checks = 0, phase = 'BOOT';
const check = condition => { if (!condition) throw Error('CHECK'); ++checks; };
async function wait(test) {
  const until = performance.now() + 15000;
  while (!test()) { if (performance.now() > until) throw Error('TIMEOUT'); await new Promise(r => setTimeout(r, 15)); }
}
let report;
try {
  const panel = document.getElementById('sapphire-dispersion-panel'), el = k => panel?.querySelector('[data-' + k + ']');
  await wait(() => el('estimate'));
  phase = 'CASES'; const rows = [];
  for (const wavelengthNm of [200,405,532,589.3,800,1064,1550,5000]) {
    el('wavelength').value = String(wavelengthNm); el('wavelength').dispatchEvent(new Event('input', { bubbles:true }));
    el('estimate').click(); await wait(() => el('status').textContent.startsWith('Indices evaluated.'));
    const row = JSON.parse(el('result').textContent);
    check(row.wavelengthNm === wavelengthNm && row.temperatureC === 20 && row.ordinary > row.extraordinary &&
      !row.scientificAdmission && !row.experimentalValidation && row.extinction === 'not-provided');
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(row)));
    rows.push(Array.from(new Uint8Array(digest), v => v.toString(16).padStart(2,'0')).join(''));
  }
  phase = 'BOUNDS'; el('wavelength').value = '199'; el('wavelength').dispatchEvent(new Event('input', { bubbles:true }));
  el('estimate').click(); await wait(() => el('status').textContent.includes('unavailable')); check(el('result').textContent === '');
  phase = 'CANCEL'; el('wavelength').value = '800'; el('wavelength').dispatchEvent(new Event('input', { bubbles:true }));
  el('estimate').click(); el('cancel').click(); await new Promise(r => setTimeout(r,30));
  check(el('result').textContent === '' && el('status').textContent.includes('cancelled'));
  phase = 'CHANGE'; el('estimate').click(); el('wavelength').value = '900'; el('wavelength').dispatchEvent(new Event('input', { bubbles:true }));
  await new Promise(r => setTimeout(r,30)); check(el('result').textContent === '' && el('status').textContent.includes('changed'));
  report = { ok:true, checks, rows };
} catch { report = { ok:false, phase }; }
const nonce = new URL(location.href).searchParams.get('nonce');
await fetch('/__sapphire_dispersion_result', { method:'POST', headers:{'content-type':'application/json','x-fixture-nonce':nonce}, body:JSON.stringify(report) });
