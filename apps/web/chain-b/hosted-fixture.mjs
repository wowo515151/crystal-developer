// Authored-data-only browser qualification. Uses the actual mounted controls.
const check = (v, code) => { if (!v) throw Error(code); };
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
async function wait(test, code) {
  const end = performance.now() + 30000;
  while (!test()) { check(performance.now() < end, code); await sleep(20); }
}
const digest = async s => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s))),
  b => b.toString(16).padStart(2,'0')).join('');
const nonce = new URL(location.href).searchParams.get('nonce');
async function report(value) {
  await fetch('/__chain_b_result', { method: 'POST', headers: { 'content-type': 'application/json', 'x-fixture-nonce': nonce },
    body: JSON.stringify(value) });
}
try {
  const fixture = (await (await fetch('/tests/fixtures/rdkit-descriptors-reference.json')).json()).cases[0];
  check(fixture.id === 'rdkit-water-v2000', 'FIXTURE');
  const sdf = fixture.input.molBlock + '> <PUBCHEM_COMPOUND_CID>\n1\n\n$$$$\n';
  const embedded = location.pathname === '/index.html';
  let capture, providerCalls = 0;
  const prefix = embedded ? 'workbench-chain-b-' : '';
  const el = name => { const e = document.getElementById(prefix + name); check(e, 'ELEMENT'); return e; };
  const text = name => el(name).textContent;
  await wait(() => document.getElementById(prefix + 'prepare'), 'MOUNT');
  if (embedded) {
    capture = JSON.parse(sessionStorage.getItem('chain-b-standalone') || 'null')?.capture;
    check(capture, 'SHARED_CAPTURE');
    const { chainAView } = await import('/apps/web/owned-workbench/entry.mjs');
    chainAView.setCapture({ schemaVersion:1, records:[capture] });
    el('cid').value = '1'; el('use').click();
  } else {
    const { chainBSource } = await import('/apps/web/chain-b/entry.mjs');
    const originalFetch = globalThis.fetch;
    globalThis.fetch = (url, init) => {
      if (String(url) === 'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/1/SDF?record_type=3d') {
        providerCalls++; return Promise.resolve(new Response(sdf, { status:200 }));
      }
      if (String(url).startsWith('https://')) throw Error('UNDECLARED_PROVIDER');
      return originalFetch(url, init);
    };
    const source = name => document.querySelector('[data-source-part="' + name + '"]');
    try {
      source('cids').value = '1'; source('acquire').click();
      await wait(() => source('status').textContent.startsWith('Retained 1 requested'), 'ACQUIRE');
      capture = chainBSource.getCapture('1');
    } finally { globalThis.fetch = originalFetch; }
    check(providerCalls === 1 && capture.sha256 === await digest(sdf), 'AUTHORED_PROVIDER');
    el('cid').value = '1'; el('use').click();
  }
  el('prepare').click();
  await wait(() => !el('run').disabled, 'PREFLIGHT');
  const preflight = JSON.parse(text('preflight'));
  check(preflight.captureSHA256 === capture.sha256 && preflight.atomCount === 3, 'PREFLIGHT_BINDING');
  const { capturedChainBBrowserSnapshot: pool } = await import('/dataviewer/solvers/adapters/chain-b-captured-browser-host.mjs');
  el('run').click();
  check(pool().busy === 1, 'DISPATCH_LEASE');
  el('cancel').click();
  check(pool().busy === 1 && pool().cancellations > 0 && text('status').includes('cancelled'), 'CANCEL_LEASE');
  await wait(() => pool().busy === 0, 'SETTLEMENT');
  check(!text('result'), 'NO_LATE_PUBLICATION');
  el('prepare').click(); await wait(() => !el('run').disabled, 'REPREPARE');
  el('run').click();
  await wait(() => text('status').startsWith('Ensemble retained.') || text('status').startsWith('Run unavailable:'), 'RUN');
  check(text('status').startsWith('Ensemble retained.'), 'NATIVE_RESULT');
  const view = JSON.parse(text('result'));
  check(view.outcome === 'sampled-candidates' && view.attempts.length === 2 &&
    view.attempts.every(a => a.status === 'success' && a.generated.energyDifference <= 1e-8), 'CANDIDATES');
  const other = view.attempts.find(a => a.status === 'success' && a.seed !== view.selectedSeed);
  check(other, 'ALTERNATE_CANDIDATE');
  el('candidate').value = String(other.seed); el('candidate').dispatchEvent(new Event('change'));
  el('export-candidate').click();
  check(el('export-candidate').getAttribute('aria-busy') === 'true', 'EXPORT_PENDING');
  el('candidate').value = String(view.selectedSeed); el('candidate').dispatchEvent(new Event('change'));
  await wait(() => el('export-candidate').getAttribute('aria-busy') === 'false', 'STALE_EXPORT_SETTLED');
  check(!el('selection').value, 'STALE_EXPORT_REJECTED');
  const summary = text('result-summary');
  el('iterations').value = '500'; el('iterations').dispatchEvent(new Event('input'));
  check(text('result-summary') === summary && text('source-summary') === 'No source inspected.', 'RETAINED_LABELS');
  el('iterations').value = '1000'; el('iterations').dispatchEvent(new Event('input'));
  el('candidate').value = String(other.seed); el('candidate').dispatchEvent(new Event('change')); el('export-candidate').click();
  await wait(() => !!el('selection').value, 'CANDIDATE_EXPORT');
  const selection = JSON.parse(el('selection').value);
  check(selection.candidate.seed === other.seed && selection.candidate.candidateSHA256 === other.candidateSHA256 &&
    selection.candidate.coordinatesAngstrom.length === 3, 'SELECTION');
  el('export-project').click(); const project = el('project').value;
  el('inspect').click();
  await wait(() => text('status').startsWith('Imported evidence inspected.') || text('status').startsWith('Project rejected:'), 'INSPECT');
  check(text('status').startsWith('Imported evidence inspected.') && JSON.parse(text('result')).trust === 'integrity-checked-untrusted' &&
    pool().busy === 0, 'INERT');
  const row = { project, capture, selection, ensembleSHA256:view.ensembleSHA256, pool:pool(), preflight,
    providerCalls, source:'authored mocked provider response; no live retrieval' };
  if (!embedded) {
    sessionStorage.setItem('chain-b-standalone', JSON.stringify(row));
    location.replace('/index.html?nonce=' + nonce);
  } else {
    const standalone = JSON.parse(sessionStorage.getItem('chain-b-standalone') || 'null');
    check(standalone && standalone.ensembleSHA256 === row.ensembleSHA256, 'SHARED_PARITY');
    await report({ ok:true, standalone, embedded:row });
  }
} catch (error) { await report({ ok:false, code:String(error.message).slice(0,64) }); }
