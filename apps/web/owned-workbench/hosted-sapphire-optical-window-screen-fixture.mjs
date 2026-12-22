let checks = 0, phase = 'BOOT';
const check = condition => { if (!condition) throw Error('CHECK'); ++checks; };
async function wait(test) {
  const until = performance.now() + 15000;
  while (!test()) { if (performance.now() > until) throw Error('TIMEOUT'); await new Promise(r => setTimeout(r,15)); }
}
let report;
try {
  const panel = document.getElementById('sapphire-optical-screen-panel'), el = k => panel?.querySelector('[data-' + k + ']');
  await wait(() => el('estimate'));
  phase = 'CASES'; const rows = [];
  const cases = [
    {w:'405,589.3,1064',v:[1.75,1.80,1.74,1.79,.007,.010],status:'pass'},
    {w:'200,5000',v:[0,10,0,10,0,10],status:'pass'},
    {w:'589.3',v:[1,1.1,0,10,0,10],status:'fail'},
    {w:'532,800',v:[0,10,0,10,.1,.2],status:'fail'}];
  const set = (key,value) => { el(key).value = String(value); el(key).dispatchEvent(new Event('input',{bubbles:true})); };
  for (const c of cases) {
    set('wavelengths',c.w); ['omin','omax','emin','emax','bmin','bmax'].forEach((k,i) => set(k,c.v[i]));
    el('estimate').click(); await wait(() => el('status').textContent.startsWith('Optical windows screened:'));
    const row = JSON.parse(el('result').textContent);
    check(row.status === c.status && row.input.temperatureC === 20 && !row.scientificAdmission && row.extinction === 'not-evaluated');
    const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(row)));
    rows.push(Array.from(new Uint8Array(digest),v => v.toString(16).padStart(2,'0')).join(''));
  }
  phase = 'BOUNDS'; set('omin',2); set('omax',1); el('estimate').click();
  await wait(() => el('status').textContent.includes('unavailable')); check(el('result').textContent === '');
  phase = 'CANCEL'; set('omin',0); set('omax',10); el('estimate').click(); el('cancel').click();
  await new Promise(r => setTimeout(r,30)); check(el('result').textContent === '' && el('status').textContent.includes('cancelled'));
  phase = 'CHANGE'; el('estimate').click(); set('wavelengths','600');
  await new Promise(r => setTimeout(r,30)); check(el('result').textContent === '' && el('status').textContent.includes('changed'));
  report = {ok:true,checks,rows};
} catch { report = {ok:false,phase}; }
const nonce = new URL(location.href).searchParams.get('nonce');
await fetch('/__sapphire_optical_window_screen_result',{method:'POST',headers:{'content-type':'application/json','x-fixture-nonce':nonce},body:JSON.stringify(report)});
