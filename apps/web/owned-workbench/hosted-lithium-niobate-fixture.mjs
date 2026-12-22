let checks = 0, phase = 'BOOT';
const check = condition => { if (!condition) throw Error('CHECK'); ++checks; };
async function wait(test) {
  const until = performance.now() + 15000;
  while (!test()) { if (performance.now() > until) throw Error('TIMEOUT'); await new Promise(r => setTimeout(r, 15)); }
}
let report;
try {
  const panel = document.getElementById('lithium-niobate-panel'), el = k => panel?.querySelector('[data-' + k + ']');
  await wait(() => el('estimate'));
  phase = 'CASES';
  const rows = [];
  for (const [temperatureC,strain3,field3VPerM] of [[25,0.0001,1000],[100,0,1000],[200,0.0001,0],
      [300,-0.0001,1000],[400,0,0],[500,0.0002,-1000],[600,0.0001,500],[700,0.0001,1000],[800,0,1000],[900,0.0001,1000]]) {
    for (const [key,value] of [['temperature',temperatureC],['strain',strain3],['field',field3VPerM]]) {
      el(key).value = String(value); el(key).dispatchEvent(new Event('input', { bubbles: true }));
    }
    el('estimate').click(); await wait(() => el('status').textContent.startsWith('Response evaluated.'));
    const row = JSON.parse(el('result').textContent);
    check(row.temperatureC === temperatureC && row.strain3 === strain3 && row.field3VPerM === field3VPerM &&
      !row.scientificAdmission && !row.experimentalValidation && row.uncertainty === 'unknown');
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(row)));
    rows.push(Array.from(new Uint8Array(digest), v => v.toString(16).padStart(2,'0')).join(''));
  }
  phase = 'BOUNDS';
  el('field').value = '1000001'; el('field').dispatchEvent(new Event('input', { bubbles:true }));
  el('estimate').click(); await wait(() => el('status').textContent.includes('unavailable'));
  check(el('result').textContent === '');
  phase = 'CANCEL';
  el('field').value = '1000'; el('field').dispatchEvent(new Event('input', { bubbles:true }));
  el('estimate').click(); el('cancel').click(); await new Promise(r => setTimeout(r,30));
  check(el('result').textContent === '' && el('status').textContent.includes('cancelled'));
  phase = 'CHANGE';
  el('estimate').click(); el('strain').value = '0.0002'; el('strain').dispatchEvent(new Event('input', { bubbles:true }));
  await new Promise(r => setTimeout(r,30)); check(el('result').textContent === '' && el('status').textContent.includes('changed'));
  report = { ok:true, checks, rows };
} catch { report = { ok:false, phase }; }
const nonce = new URL(location.href).searchParams.get('nonce');
await fetch('/__lithium_niobate_result', { method:'POST', headers:{'content-type':'application/json','x-fixture-nonce':nonce}, body:JSON.stringify(report) });
