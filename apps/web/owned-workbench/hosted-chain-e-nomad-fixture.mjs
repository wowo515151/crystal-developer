import { reopenChainEProject } from '/packages/chains/src/chain-e.js';
import { sha256Text } from '/packages/chains/src/sha256.js';
import { inspectRetainedChainEvidence } from '/apps/headless/src/retained-chain-evidence.js';

// Authored responses exercise the actual client and project handoff. No provider is contacted.
const check = (value, code) => { if (!value) throw Error(code); };
const el = id => document.getElementById(id);
const part = name => el('chain-e-panel').querySelector(`[data-part="${name}"]`);
const wait = async test => { const end = performance.now() + 15000;
  while (!test()) { check(performance.now() < end, 'WAIT'); await new Promise(r => setTimeout(r, 25)); } };
const rejects = async fn => { try { await fn(); return false; } catch { return true; } };
const ids = ['A'.repeat(20), 'B'.repeat(20), 'C'.repeat(20)];
const hits = ids.map((id, i) => ({ entry_id: id, upload_id: 'authored-upload-' + i, mainfile: 'authored-' + i,
  results: { material: { chemical_formula_hill: 'ZnO', chemical_formula_reduced: 'ZnO', nsites: 2 } } }));
const realFetch = fetch.bind(globalThis), calls = [];
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(typeof url === 'string' ? url : url.url, location.href);
  if (u.origin === 'https://nomad-lab.eu') {
    check(init.method === 'POST' && init.credentials === 'omit' && init.redirect === 'error', 'REQUEST_POLICY');
    const body = JSON.parse(init.body);
    if (u.pathname === '/prod/v1/api/v1/entries/query') {
      check(body.owner === 'public', 'PUBLIC_ONLY');
      const selected = body.query.entry_id;
      calls.push(selected ? 'entry:' + selected : 'formula');
      return Response.json({ data: selected ? hits.filter(hit => hit.entry_id === selected) : hits });
    }
    check(u.pathname === '/prod/v1/api/v1/graph/query', 'GRAPH_ROUTE');
    const keys = Object.keys(body.entries ?? {}); check(keys.length === 1, 'GRAPH_ID');
    const index = ids.indexOf(keys[0]); check(index >= 0, 'UNKNOWN_ID');
    calls.push('graph:' + keys[0]);
    const optimade = { chemical_formula_reduced: 'ZnO', chemical_formula_descriptive: 'ZnO', nsites: 2,
      lattice_vectors: [[4,0,0],[0,5,0],[0,0,6]], dimension_types: index === 1 ? [1,1,0] : [1,1,1],
      cartesian_site_positions: [[0,0,0],[1.25,1.5,2]], species_at_sites: ['Zn','O'],
      species: ['Zn','O'].map(name => ({ name, chemical_symbols: [name], concentration: [1] })) };
    return Response.json({ entries: { [keys[0]]: { archive: { metadata: { entry_id: keys[0], upload_id: hits[index].upload_id,
      license: index === 2 ? 'CC BY-NC 4.0' : 'CC BY 4.0', optimade } } } } });
  }
  check(u.origin === location.origin, 'EXTERNAL_REQUEST'); return realFetch(url, init);
};
let report, phase = 'IMPORT';
try {
  await import('/apps/web/owned-workbench/entry.mjs');
  const saved = JSON.parse(sessionStorage.getItem('chain-e-nomad') ?? 'null');
  if (!saved) {
    await wait(() => el('chain-f-panel').querySelector('[data-part="status"]').textContent === 'Source studies loaded.');
    phase = 'PROJECT'; el('title').value = 'Authored periodic source'; el('create').click();
    await wait(() => el('project-state').textContent.includes('indexeddb'));
    phase = 'SEARCH'; part('nomad-query').value = 'ZnO'; part('nomad-search').click();
    await wait(() => part('nomad-results').options.length === 3);
    part('nomad-results').value = ids[2]; part('nomad-results').dispatchEvent(new Event('change')); part('nomad-load').click();
    await wait(() => part('nomad-status').textContent.includes('license') || part('nomad-status').textContent.includes('conflict'));
    check(part('nomad-save').disabled, 'RIGHTS_DENIED');
    for (const id of [ids[1], ids[0]]) {
      if (id === ids[0]) {
        part('nomad-search').click(); await wait(() => part('nomad-results').options.length === 3);
      }
      phase = 'RETAIN'; part('nomad-results').value = id; part('nomad-results').dispatchEvent(new Event('change')); part('nomad-load').click();
      await wait(() => !part('nomad-save').disabled); part('nomad-save').click();
      await wait(() => part('nomad-status').textContent.startsWith('Source retained.'));
    }
    sessionStorage.setItem('chain-e-nomad', JSON.stringify({ id: el('project-id').value, calls })); location.reload();
  } else {
    phase = 'REOPEN_PROJECT'; el('project-id').value = saved.id; el('open').click();
    await wait(() => el('project-state').textContent.includes('indexeddb'));
    phase = 'SELECT'; part('nomad-refresh').click(); await wait(() => part('nomad-saved').options.length === 2);
    const choose = id => { const option = [...part('nomad-saved').options].find(o => o.value.endsWith(id)); check(option, 'SOURCE_OPTION');
      part('nomad-saved').value = option.value; part('nomad-saved').dispatchEvent(new Event('change')); };
    choose(ids[1]); check(part('nomad-run').disabled && part('nomad-status').textContent.includes('three-dimensional'), 'AXES_DENIED');
    choose(ids[0]); check(!part('nomad-run').disabled, 'RUN_ENABLED');
    phase = 'RUN'; part('nomad-run').click(); await wait(() => part('status').textContent.includes('Native chain completed'));
    const source = JSON.parse(part('source').textContent), mapping = JSON.parse(part('mapping').textContent), plane = JSON.parse(part('plane').textContent);
    check(source.source.id === 'nomad-structure:' + ids[0] && source.retainedSource.providerRecordId === ids[0] &&
      source.retainedSource.rights.status === 'source-declared-rights-not-independently-verified' &&
      source.retainedSource.upstreamRawBodySHA256 === null && source.record.data.includes('1.250000'), 'SOURCE_BINDING');
    check(mapping.periodicAxes.join(',') === '1,1,1' && mapping.mapping.length === 2 && mapping.mapping[1].element === 'O' &&
      Math.abs(plane.dSpacingAngstrom - 4) < 1e-10, 'GEOMETRY');
    check(part('steps').children.length === 2 && [...part('steps').children].every(x => x.textContent.includes('succeeded')), 'STEPS');
    phase = 'EXPORT'; part('export').click(); await wait(() => part('package').value.length > 0);
    const text = part('package').value, opened = await reopenChainEProject(text);
    check(opened.trust === 'integrity-checked-untrusted' && opened.result.inputs.record.externalReference.recordSHA256 === source.retainedSource.recordSHA256, 'INERT_BINDING');
    phase = 'RETAIN_EVIDENCE'; part('save-evidence').click(); await wait(() => part('status').textContent.startsWith('Evidence retained in '));
    el('inspect-chain-evidence').click(); await wait(() => el('retained-chain-select').options.length === 1);
    el('show-chain-package').click(); await wait(() => el('retained-chain-package').value.length > 0);
    el('export-chain-project-text').click(); await wait(() => el('retained-project-text').value.length > 0);
    const project = JSON.parse(el('retained-project-text').value);
    const retainedRecord = project.revisions.at(-1).document.authoredRecords.find(row => row.owner === 'chain-e');
    const retained = await inspectRetainedChainEvidence(retainedRecord);
    check(retained.trust === 'integrity-checked-untrusted', 'RETAINED_TRUST');
    phase = 'INSPECT'; const before = calls.length;
    part('package').value = text; part('reopen').click(); await wait(() => part('status').textContent.includes('Imported evidence remains unverified'));
    check(part('identity').textContent.includes('Imported') && part('save-evidence').disabled && calls.length === before, 'NO_AUTHORITY');
    sessionStorage.removeItem('chain-e-nomad');
    report = { ok: true, sourceId: source.source.id, referenceSHA256: source.retainedSource.recordSHA256,
      projectSHA256: await sha256Text(text), dSpacingAngstrom: plane.dSpacingAngstrom, providerCalls: saved.calls,
      rightsDenied: true, non3DUnavailable: true, projectReloaded: true, sourceBound: true, importedInert: true, inspectFetches: 0,
      substitution: 'authored NOMAD responses; no live provider or rights verification', scientificAdmission: false };
  }
} catch (error) { report = { ok: false, phase, code: String(error.message).slice(0, 96) }; }
if (report) await realFetch('/__chain_e_nomad_result', { method: 'POST', headers: { 'Content-Type': 'application/json',
  'X-Fixture-Nonce': new URL(location.href).searchParams.get('nonce') }, body: JSON.stringify(report) });
