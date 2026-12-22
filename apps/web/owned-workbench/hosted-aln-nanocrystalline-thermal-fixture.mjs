let checks = 0, phase = 'BOOT';
const check = condition => { if (!condition) throw Error('CHECK'); ++checks; };
async function wait(test) {
  const until = performance.now() + 15000;
  while (!test()) { if (performance.now() > until) throw Error('TIMEOUT'); await new Promise(r => setTimeout(r,15)); }
}
let report;
try {
  const panel = document.getElementById('aln-thermal-panel'), el = k => panel?.querySelector('[data-' + k + ']');
  await wait(() => el('estimate'));
  phase = 'CASES'; const rows = [];
  for (const [grainSizeNm,porosity] of [[110,.09],[220,.01],[110,.01],[220,.09],[150,.04],[180,.02],[120,.05],[200,.03]]) {
    el('grain').value = String(grainSizeNm); el('grain').dispatchEvent(new Event('input',{bubbles:true}));
    el('porosity').value = String(porosity); el('porosity').dispatchEvent(new Event('input',{bubbles:true}));
    el('estimate').click(); await wait(() => el('status').textContent.startsWith('Thermal model evaluated.'));
    const row = JSON.parse(el('result').textContent);
    check(row.grainSizeNm === grainSizeNm && row.porosity === porosity && row.temperatureCondition === 'room-temperature-as-reported' &&
      !row.scientificAdmission && !row.experimentalValidation && row.strength === 'not-predicted');
    const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(row)));
    rows.push(Array.from(new Uint8Array(digest),v => v.toString(16).padStart(2,'0')).join(''));
  }
  phase = 'BOUNDS'; el('grain').value = '109'; el('grain').dispatchEvent(new Event('input',{bubbles:true}));
  el('estimate').click(); await wait(() => el('status').textContent.includes('unavailable')); check(el('result').textContent === '');
  phase = 'CANCEL'; el('grain').value = '110'; el('grain').dispatchEvent(new Event('input',{bubbles:true}));
  el('estimate').click(); el('cancel').click(); await new Promise(r => setTimeout(r,30));
  check(el('result').textContent === '' && el('status').textContent.includes('cancelled'));
  phase = 'CHANGE'; el('estimate').click(); el('grain').value = '120'; el('grain').dispatchEvent(new Event('input',{bubbles:true}));
  await new Promise(r => setTimeout(r,30)); check(el('result').textContent === '' && el('status').textContent.includes('changed'));
  report = {ok:true,checks,rows};
} catch { report = {ok:false,phase}; }
const nonce = new URL(location.href).searchParams.get('nonce');
await fetch('/__aln_nanocrystalline_thermal_result',{method:'POST',headers:{'content-type':'application/json','x-fixture-nonce':nonce},body:JSON.stringify(report)});
