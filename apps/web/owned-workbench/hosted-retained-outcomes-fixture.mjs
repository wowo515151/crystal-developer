import { canonical } from '/packages/imports/src/json.js';
import { sha256Text } from '/packages/chains/src/sha256.js';
import { reopenChainDProject } from '/packages/chains/src/chain-d.js';
import { reopenChainEProject } from '/packages/chains/src/chain-e.js';
import { inspectRetainedChainEvidence } from '/apps/headless/src/retained-chain-evidence.js';

const check = (value, code) => { if (!value) throw Error(code); };
const el = id => document.getElementById(id);
const part = (root, name) => root.querySelector(`[data-part="${name}"]`);
const status = root => part(root, 'status').textContent;
const rejected = async action => { try { await action(); return false; } catch { return true; } };
let phase = 'IMPORT', fetchCount = 0;
const realFetch = globalThis.fetch.bind(globalThis);
globalThis.fetch = (...args) => { fetchCount++; return realFetch(...args); };
async function wait(predicate) {
  const deadline = performance.now() + 15000;
  while (!predicate()) {
    check(performance.now() < deadline, 'DOM_TIMEOUT');
    await new Promise(resolve => setTimeout(resolve, 25));
  }
}
async function click(root, button, expected) {
  part(root, button).click();
  await wait(() => status(root).startsWith(expected) || /rejected:/i.test(status(root)));
  check(status(root).startsWith(expected), 'ACTION_REJECTED');
}
async function projectText() {
  el('retained-project-text').value = ''; el('export-chain-project-text').click();
  await wait(() => el('retained-project-text').value.length > 0);
  return el('retained-project-text').value;
}
async function initial() {
  phase = 'CREATE'; el('title').value = 'Synthetic retained outcomes'; el('create').click();
  await wait(() => el('project-state').textContent.includes('indexeddb'));
  const id = el('project-id').value, a = el('chain-a-panel'), d = el('chain-d-panel'), e = el('chain-e-panel'), f = el('chain-f-panel');
  const save = root => click(root, 'save-evidence', 'Evidence retained in ' + id + ' · durable.');
  phase = 'D_INVALID';
  check(part(d, 'save-evidence').disabled, 'NO_INITIAL_EVIDENCE');
  part(d, 'sites').value = 'A'; part(d, 'run').click();
  await wait(() => status(d).startsWith('Operation rejected:'));
  check(part(d, 'save-evidence').disabled, 'INVALID_NO_EVIDENCE');
  phase = 'D_SUCCESS'; part(d, 'path').click();
  await click(d, 'run', 'Result retained.'); await save(d);
  phase = 'D_FAILURE'; part(d, 'overlap').click();
  await click(d, 'run', 'Result retained.');
  check(part(d, 'metrics').textContent.includes('Model withheld'), 'D_WITHHELD'); await save(d);
  phase = 'E_SUCCESS'; await click(e, 'run', 'Native chain completed.'); await save(e);
  phase = 'E_FAILURE'; for (const axis of ['h','k','l']) part(e, axis).value = '0';
  await click(e, 'run', 'Native chain completed.');
  check(part(e, 'plane').textContent === 'Plane unavailable.', 'E_WITHHELD'); await save(e);
  const { chainAView } = await import('/apps/web/owned-workbench/entry.mjs');
  const missing = cid => ({ cid, unavailable: { code: 'UNAVAILABLE', message: 'Authored missing fixture.' } });
  const make = async (cid, dimension = 3) => {
    const atoms = [0,1,2].map(i => [i, i % 2, 0].map(x => x.toFixed(4).padStart(10)).join('') + ' C');
    const sdf = [cid, 'Authored synthetic fixture 3D', '', '  3  0 V2000', ...atoms, 'M  END',
      '> <PUBCHEM_COMPOUND_CID>', cid, '', '$$$$', ''].join('\n');
    return { cid, sourceUrl: 'https://pubchem.ncbi.nlm.nih.gov/compound/' + cid,
      retrievalUrl: 'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/' + cid + '/SDF?record_type=' + dimension + 'd',
      retrievedAt: '2026-12-19T00:00:00.000Z', rights: 'Authored synthetic fixture. No provider retrieval.',
      representation: 'PubChem SDF text returned by maintained client', dimension,
      identityCheck: 'Embedded CID matches the requested CID.', sdf, sha256: await sha256Text(sdf) };
  };
  phase = 'A_MISSING'; chainAView.setCapture({ schemaVersion: 2, cids: ['11','13'], records: [missing('11'), missing('13')] });
  await click(a, 'run', 'Completed 0 of 2 requested records.'); await save(a);
  phase = 'A_REJECTED'; chainAView.setCapture({ schemaVersion: 2, cids: ['11','13'], records: [missing('11'), await make('13', 2)] });
  await click(a, 'run', 'Completed 0 of 2 requested records.');
  part(a, 'selection').value = '13'; part(a, 'selection').dispatchEvent(new Event('change')); await save(a);
  phase = 'A_V1'; chainAView.setCapture({ schemaVersion: 2, cids: ['11'], records: [await make('11')] });
  await click(a, 'run', 'Completed 1 of 1 requested records.'); await save(a);
  phase = 'F_V1'; await wait(() => status(f) === 'Source studies loaded.');
  await click(f, 'run', 'Native case retained.'); await save(f);
  phase = 'EXPORT'; const text = await projectText(), project = JSON.parse(text);
  const records = project.revisions.at(-1).document.authoredRecords.filter(row => row.kind === 'retained-chain-evidence');
  check(records.length === 8 && records.map(r => r.version).join() === '2,2,2,2,2,2,1,1', 'VERSIONS');
  check(new TextEncoder().encode(text).length <= 8 * 1024 * 1024 && records.every(r =>
    new TextEncoder().encode(r.packageText).length <= 2 * 1024 * 1024), 'LIMITS');
  sessionStorage.setItem('retained-outcomes-fixture', JSON.stringify({ id, revision: project.revision,
    projectSHA256: await sha256Text(text), hashes: records.map(r => r.sha256) }));
  location.reload();
}
async function reopened(saved) {
  phase = 'OPEN'; const a = el('chain-a-panel'), d = el('chain-d-panel'), e = el('chain-e-panel');
  check(status(a) === 'No retained capture.' && status(d) === 'Ready.' && status(e) === 'Ready for a declared fixture.', 'NO_AUTO_RUN');
  el('project-id').value = saved.id; el('open').click();
  await wait(() => el('project-state').textContent.includes('revision ' + saved.revision + ' · indexeddb'));
  phase = 'STARTUP';
  await wait(() => status(el('chain-f-panel')) === 'Source studies loaded.');
  phase = 'INSPECT'; const before = fetchCount;
  el('inspect-chain-evidence').click(); await wait(() => el('retained-chain-select').options.length === 8);
  const rows = JSON.parse(el('retained-chain-data').textContent);
  check(rows.every((r, i) => r.trust === 'integrity-checked-untrusted' && r.originClaim === 'native-produced-in-session' &&
    r.sha256 === saved.hashes[i]), 'TRUST_HASH');
  const binding = rows.map(r => r.binding);
  const states = i => binding[i].steps.map(s => s.status).join();
  check(rows.map(r => r.owner).join() === 'chain-d,chain-d,chain-e,chain-e,chain-a,chain-a,chain-a,chain-f' &&
    states(0) === 'succeeded,succeeded' && states(1) === 'failed,skipped' && states(2) === 'succeeded,succeeded' &&
    states(3) === 'succeeded,failed' && binding[1].steps[0].outputSHA256 === null &&
    binding[1].steps[1].code === 'DEPENDENCY_FAILED' && binding[3].steps[1].receipt === null &&
    binding[1].source.id === 'synthetic:coincident' && binding[3].steps[1].parameters.millerIndices.join() === '0,0,0', 'D_E_OUTCOMES');
  check(binding[4].sourceCaptureTrust === 'caller-supplied-unverified' && binding[4].counts.requested === 2 &&
    binding[4].counts.unavailable === 2 && binding[4].counts.scientificallyQualified === 0 &&
    binding[4].rows.every(r => r.status === 'unavailable' && r.result === null && r.source.unavailable) &&
    binding[5].selection.cid === '13' && binding[5].rows[1].status === 'rejected' && binding[5].rows[1].reason &&
    binding[5].rows[1].result === null && binding[5].rows[1].source.sha256, 'A_OUTCOMES');
  const packages = [];
  for (let i = 0; i < rows.length; i++) {
    el('retained-chain-select').value = String(i); el('retained-chain-package').value = ''; el('show-chain-package').click();
    await wait(() => el('retained-chain-package').value.length > 0); packages.push(el('retained-chain-package').value);
  }
  phase = 'INERT_REOPEN';
  for (const [i, root, expected] of [[0,d,'Integrity checked.'],[1,d,'Integrity checked.'],[2,e,'Integrity checked.'],[3,e,'Integrity checked.']]) {
    part(root, root === d ? 'project' : 'package').value = JSON.parse(packages[i]).entries.find(x => x.id === 'project').data;
    await click(root, 'reopen', root === d ? 'Imported evidence inspected.' : expected);
    check(part(root, 'save-evidence').disabled, 'IMPORTED_SAVE_DISABLED');
  }
  part(a, 'package').value = packages[5]; await click(a, 'reopen', 'Package integrity checked.');
  check(part(a, 'save-evidence').disabled, 'A_IMPORTED_SAVE_DISABLED');
  check(fetchCount === before, 'INERT_NETWORK');
  phase = 'TAMPER'; const text = await projectText();
  check(await sha256Text(text) === saved.projectSHA256, 'EXACT_PROJECT_EXPORT');
  const records = JSON.parse(text).revisions.at(-1).document.authoredRecords;
  for (const i of [1,3,4,5]) {
    const bad = structuredClone(records[i]);
    if (i < 4) bad.binding.steps.find(s => s.status !== 'succeeded').code = 'INVENTED';
    else bad.binding.rows[0].status = 'succeeded';
    const { sha256: _old, ...body } = bad; bad.sha256 = await sha256Text(canonical(body));
    check(await rejected(() => inspectRetainedChainEvidence(bad)), 'RESEALED_BINDING');
  }
  for (const [i, reopen] of [[1,reopenChainDProject],[3,reopenChainEProject]]) {
    const project = JSON.parse(JSON.parse(packages[i]).entries.find(x => x.id === 'project').data);
    const rev = project.revisions.at(-1), record = rev.document.authoredRecords[0];
    const node = record.result.results.find(n => n.status !== 'succeeded'); node.code = 'bad-code';
    const { sha256: _old, ...body } = record; record.sha256 = await sha256Text(canonical(body));
    rev.hash = await sha256Text(JSON.stringify(rev.document));
    check(await rejected(() => reopen(JSON.stringify(project))), 'RESEALED_NEGATIVE');
  }
  sessionStorage.removeItem('retained-outcomes-fixture');
  return { ok: true, projectId: saved.id, revision: saved.revision, projectSHA256: saved.projectSHA256,
    records: rows.map((r, i) => ({ owner: r.owner, version: records[i].version, sha256: r.sha256, packageSHA256: r.packageSHA256,
      trust: r.trust, originClaim: r.originClaim, source: binding[i].source ?? null,
      captureSHA256: binding[i].captureSHA256 ?? null, selection: binding[i].selection ?? null,
      counts: binding[i].counts ?? null, rows: binding[i].rows?.map(x => ({ cid: x.cid, status: x.status, reason: x.reason })) ?? null,
      inputsSHA256: binding[i].inputsSHA256 ?? null, definitionSHA256: binding[i].definitionSHA256 ?? null,
      steps: (binding[i].steps ?? []).map(s => ({ id: s.id, status: s.status ?? 'succeeded', code: s.code ?? null,
        method: s.method ?? null, outputSHA256: s.outputSHA256 ?? null })) })),
    invalidNoEvidence: true, importedSaveDisabled: true, inertNetworkRequests: fetchCount - before,
    resealedBindingRejected: true, resealedNegativeRejected: true, exactProjectExport: true,
    substitutions: ['Authored synthetic SDF, unavailable outcomes and fixed synthetic D/E/F fixtures; no provider retrieval'] };
}
let report;
try {
  await import('/apps/web/owned-workbench/entry.mjs');
  const saved = JSON.parse(sessionStorage.getItem('retained-outcomes-fixture') ?? 'null');
  if (saved) report = await reopened(saved); else await initial();
} catch (error) { report = { ok: false, phase, code: String(error.message).slice(0, 96) }; }
if (report) await realFetch('/__retained_outcomes_result', { method: 'POST', headers: { 'Content-Type': 'application/json',
  'X-Fixture-Nonce': new URL(location.href).searchParams.get('nonce') }, body: JSON.stringify(report) });
