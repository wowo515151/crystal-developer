// Authored provider responses, including deliberately late returns after abort.
const check = (value, code) => { if (!value) throw Error(code); };
const el = id => document.getElementById(id);
const part = name => el('chain-e-panel').querySelector(`[data-part="${name}"]`);
const wait = async test => { const end = performance.now() + 15000;
  while (!test()) { check(performance.now() < end, 'WAIT'); await new Promise(r => setTimeout(r, 25)); } };
const ids = ['A'.repeat(20), 'B'.repeat(20)];
const hits = ids.map((id, i) => ({ entry_id: id, upload_id: 'authored-upload-' + i, mainfile: 'authored-' + i,
  results: { material: { chemical_formula_hill: 'ZnO', chemical_formula_reduced: 'ZnO', nsites: 2 } } }));
const realFetch = fetch.bind(globalThis), calls = [];
let nextHold, held;
function hold(kind) {
  check(!nextHold, 'HOLD_ALREADY_ARMED');
  let release; const gate = new Promise(resolve => { release = resolve; });
  const item = { kind, gate, release, entered: false, aborted: false, returned: false };
  nextHold = item; held = item; return item;
}
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(typeof url === 'string' ? url : url.url, location.href);
  if (u.origin !== 'https://nomad-lab.eu') { check(u.origin === location.origin, 'EXTERNAL'); return realFetch(url, init); }
  check(init.method === 'POST' && init.credentials === 'omit' && init.redirect === 'error', 'REQUEST_POLICY');
  const body = JSON.parse(init.body);
  const kind = u.pathname === '/prod/v1/api/v1/entries/query' ? (body.query.entry_id ? 'entry' : 'search')
    : u.pathname === '/prod/v1/api/v1/graph/query' ? 'graph' : 'unknown';
  check(kind !== 'unknown', 'ROUTE'); calls.push(kind);
  const delay = nextHold?.kind === kind ? nextHold : null;
  if (delay) {
    nextHold = null; delay.entered = true;
    check(init.signal instanceof AbortSignal, 'SIGNAL');
    init.signal.addEventListener('abort', () => { delay.aborted = true; }, { once: true });
    await delay.gate; // Deliberately return even after abort to exercise the native publication guards.
    delay.returned = true;
  }
  if (kind === 'search') {
    check(body.owner === 'public', 'PUBLIC');
    return Response.json({ data: delay ? [hits[1]] : [hits[0]] });
  }
  if (kind === 'entry') {
    check(body.owner === 'public', 'PUBLIC');
    return Response.json({ data: hits.filter(hit => hit.entry_id === body.query.entry_id) });
  }
  const keys = Object.keys(body.entries ?? {}), index = ids.indexOf(keys[0]);
  check(keys.length === 1 && index >= 0, 'GRAPH_ID');
  const optimade = { chemical_formula_reduced: 'ZnO', chemical_formula_descriptive: 'ZnO', nsites: 2,
    lattice_vectors: [[4,0,0],[0,5,0],[0,0,6]], dimension_types: [1,1,1],
    cartesian_site_positions: [[0,0,0],[1.25,1.5,2]], species_at_sites: ['Zn','O'],
    species: ['Zn','O'].map(name => ({ name, chemical_symbols: [name], concentration: [1] })) };
  return Response.json({ entries: { [keys[0]]: { archive: { metadata: { entry_id: keys[0], upload_id: hits[index].upload_id,
    license: 'CC BY 4.0', optimade } } } } });
};
let report, phase = 'IMPORT';
try {
  await import('/apps/web/owned-workbench/entry.mjs');
  await wait(() => el('chain-f-panel').querySelector('[data-part="status"]').textContent === 'Source studies loaded.');
  phase = 'PREPARE'; el('title').value = 'Cancellation source'; el('create').click();
  await wait(() => el('project-state').textContent.includes('indexeddb'));
  const originalProject = el('project-id').value;
  part('nomad-query').value = 'ZnO'; part('nomad-search').click(); await wait(() => part('nomad-results').options.length === 1);
  part('nomad-load').click(); await wait(() => !part('nomad-save').disabled);
  part('nomad-save').click(); await wait(() => part('nomad-status').textContent.startsWith('Source retained.'));
  part('nomad-run').click(); await wait(() => part('status').textContent.includes('Native chain completed'));
  const priorSource = part('source').textContent, priorIdentity = part('identity').textContent;
  check(JSON.parse(priorSource).retainedSource.providerRecordId === ids[0], 'PRIOR_SOURCE');
  phase = 'CANCEL_SEARCH'; const search = hold('search'); part('nomad-search').click(); await wait(() => search.entered);
  check(!part('cancel').disabled, 'SEARCH_CANCEL_ENABLED'); part('cancel').click();
  check(search.aborted && part('cancel').disabled && !part('nomad-search').disabled, 'SEARCH_ABORT');
  part('nomad-search').click(); await wait(() => part('nomad-results').options.length === 1);
  check(part('nomad-results').value === ids[0], 'NEW_SEARCH'); search.release(); await wait(() => search.returned);
  await new Promise(r => setTimeout(r, 100));
  check(part('nomad-results').value === ids[0] && part('source').textContent === priorSource && part('identity').textContent === priorIdentity, 'LATE_SEARCH');
  phase = 'CANCEL_LOAD'; const load = hold('graph'); part('nomad-load').click(); await wait(() => load.entered);
  check(!part('cancel').disabled, 'LOAD_CANCEL_ENABLED'); part('cancel').click();
  check(load.aborted && part('nomad-save').disabled && !part('nomad-load').disabled, 'LOAD_ABORT');
  load.release(); await wait(() => load.returned); await new Promise(r => setTimeout(r, 100));
  check(part('nomad-preview').textContent === '' && part('nomad-save').disabled && part('source').textContent === priorSource, 'LATE_LOAD');
  phase = 'PROJECT_CHANGE'; const switched = hold('graph'); part('nomad-load').click(); await wait(() => switched.entered);
  el('title').value = 'Different project'; el('create').click();
  await wait(() => el('project-id').value !== originalProject && el('project-state').textContent.includes('indexeddb'));
  check(switched.aborted && part('nomad-results').options.length === 0 && part('nomad-save').disabled, 'CONTEXT_ABORT');
  switched.release(); await wait(() => switched.returned); await new Promise(r => setTimeout(r, 100));
  check(part('nomad-preview').textContent === '' && part('nomad-save').disabled && part('source').textContent === priorSource, 'CONTEXT_LATE');
  part('nomad-refresh').click(); await wait(() => part('nomad-status').textContent.includes('0 validated saved references'));
  check(part('nomad-saved').options.length === 0 && part('nomad-run').disabled, 'NEW_PROJECT_EMPTY');
  el('project-id').value = originalProject; el('open').click(); await wait(() => el('project-state').textContent.includes(originalProject));
  part('nomad-refresh').click(); await wait(() => part('nomad-saved').options.length === 1);
  check(part('nomad-saved').value.endsWith(ids[0]), 'PRIOR_RETAINED');
  report = { ok: true, searchAborted: search.aborted, loadAborted: load.aborted, contextAborted: switched.aborted,
    lateResponsesWithheld: true, priorResultAndSourceRetained: true, controlsRestored: true, priorProjectSourceRetained: true,
    calls: calls.length, substitution: 'authored NOMAD responses deliberately returned after abort', workerStopClaim: false };
} catch (error) { report = { ok: false, phase, code: String(error.message).slice(0, 96) }; }
if (report) await realFetch('/__chain_e_nomad_cancel_result', { method: 'POST', headers: { 'Content-Type': 'application/json',
  'X-Fixture-Nonce': new URL(location.href).searchParams.get('nonce') }, body: JSON.stringify(report) });
