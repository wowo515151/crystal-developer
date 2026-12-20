// Hosted-only synthetic UI coverage. Live provider evidence is collected separately.
const check = (v, code) => { if (!v) throw Error(code); };
const wait = async test => {
  const until = performance.now() + 15000;
  while (!test()) { check(performance.now() < until, 'TIMEOUT'); await new Promise(r => setTimeout(r, 25)); }
};
const el = id => document.getElementById(id);
const root = () => el('chain-a-panel');
const part = name => root().querySelector('[data-part="' + name + '"]');
const nativeFetch = fetch.bind(globalThis), calls = [];
globalThis.fetch = async (url, init) => {
  const u = new URL(typeof url === 'string' ? url : url.url, location.href);
  if (u.origin === 'https://pubchem.ncbi.nlm.nih.gov') {
    const m = /^\/rest\/pug\/compound\/cid\/(11|12|13|14)\/SDF$/.exec(u.pathname);
    check(m, 'PROVIDER_PATH'); const cid = m[1], dim = u.searchParams.get('record_type');
    calls.push(cid + ':' + dim);
    if (cid === '13' || (cid === '12' && dim === '3d')) return new Response('', { status: 404 });
    const count = cid === '14' ? 33 : 3;
    const atoms = Array.from({length:count}, (_, i) => [i, i % 2, 0].map(x => x.toFixed(4).padStart(10)).join('') + ' C');
    const sdf = [cid, 'Authored synthetic fixture ' + (dim === '2d' ? '2D' : '3D'), '', String(count).padStart(3) + '  0  0  0  0  0            999 V2000',
      ...atoms, 'M  END', '> <PUBCHEM_COMPOUND_CID>', cid, '', '$$$$', ''].join('\n');
    return new Response(sdf, {status:200});
  }
  check(u.origin === location.origin, 'EXTERNAL'); return nativeFetch(url, init);
};
let report;
try {
  await import('/apps/web/owned-workbench/entry.mjs');
  el('chain-a-cids').value = '11,12,13'; el('chain-a-acquire').click();
  await wait(() => el('chain-a-acquire-status').textContent.startsWith('Retained 3'));
  check(!part('run').disabled, 'HANDOFF'); part('run').click();
  await wait(() => part('status').textContent.startsWith('Completed '));
  check(part('status').textContent.includes('1 of 3'), 'COUNTS');
  part('selection').value = '11'; part('selection').dispatchEvent(new Event('change'));
  part('export').click(); await wait(() => part('package').value.length > 0);
  const project = JSON.parse(JSON.parse(part('package').value).entries.find(x => x.id === 'project').data);
  const study = project.revisions.at(-1).document.authoredRecords[0].study;
  check(study.selection.cid === '11' && study.selection.artifactSHA256 && study.counts.requested === 3 &&
    study.counts.scientificallyQualified === 0 && study.rows[2].status === 'unavailable', 'BINDING');
  part('reopen').click(); await wait(() => part('status').textContent.startsWith('Package integrity checked.'));
  check(part('identity').textContent.includes('Imported result'), 'UNTRUSTED');
  el('chain-a-cids').value = '14'; el('chain-a-acquire').click();
  await wait(() => el('chain-a-acquire-status').textContent.startsWith('Retained 1'));
  part('run').click(); await wait(() => part('status').textContent.startsWith('Completed '));
  check(part('status').textContent.includes('0 of 1'), 'OUTSIDE_LIMIT');
  report = {ok:true, synthetic:true, requested:3, selected:'11', unavailable:true, outsideLimit:true, calls};
} catch (error) { report = {ok:false, code:String(error.message).slice(0,48)}; }
await nativeFetch('/__chain_a_live_result', {method:'POST', headers:{'Content-Type':'application/json',
  'X-Fixture-Nonce':new URL(location.href).searchParams.get('nonce')}, body:JSON.stringify(report)});
