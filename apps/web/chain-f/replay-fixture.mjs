import { prepareChainFReplay, runChainFReplay } from './replay.mjs';
import { mountChainF } from '/apps/web/chain-f/view.mjs';
const check = (value, code) => { if (!value) throw Error(code); };
const el = id => document.getElementById(id);
const wait = async predicate => {
  const end = performance.now() + 30000;
  while (!predicate()) { check(performance.now() < end, 'TIMEOUT'); await new Promise(r => setTimeout(r, 25)); }
};
const nonce = new URL(location.href).searchParams.get('nonce');
const forward = globalThis.fetch.bind(globalThis), calls = [];
globalThis.fetch = (url, init) => { calls.push(String(url)); return forward(url, init); };
const request = async (path, signal, body) => {
  const response = await fetch(path, body === undefined ? { signal } : {
    method: 'POST', signal, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  check(response.ok, 'NATIVE'); return response.json();
};
const client = { choices: signal => request('/chain-f/cases', signal),
  prepareReplay: (project, signal) => request('/chain-f/prepare-replay', signal, { project }),
  inspect: (project, signal) => request('/chain-f/inspect', signal, { project }),
  run: (studyId, unknowns, signal) => request('/chain-f/run', signal, { studyId, unknowns }) };
let report;
try {
  await wait(() => el('status').textContent === 'Declared studies loaded.');
  const cases = [];
  for (const [id, unknown] of [['synthetic:reference:pellet-a', false], ['synthetic:reference:pellet-b', true]]) {
    el('study').value = id;
    for (const input of el('unknowns').querySelectorAll('input')) input.checked = unknown && input.value === 'prices';
    el('create').click(); await wait(() => el('status').textContent === 'Native project ready. Inspect separately.');
    const project = el('project').value, before = calls.filter(x => x === '/chain-f/run').length;
    el('prepare').click(); await wait(() => !el('recalculate').disabled);
    check(calls.filter(x => x === '/chain-f/run').length === before, 'INSPECTION_EXECUTED');
    const preview = JSON.parse(el('preview').textContent);
    check(preview.case.source.studyId === id && preview.case.unreported.includes('prices') === unknown &&
      preview.trust === 'integrity-checked-untrusted' && preview.runtimeIdentity === 'not-pinned' &&
      preview.versionBinding.protocol === 'chain-f-replay@2' &&
      /^[a-f0-9]{64}$/.test(preview.versionBinding.operatorContractsSHA256) &&
      preview.versionBinding.source.manifestSHA256 === preview.case.source.manifestSHA256, 'PREVIEW');
    const changed = structuredClone(preview); changed.projectSHA256 = '0'.repeat(64);
    let rejected = false;
    try { await runChainFReplay(client, project, changed); } catch { rejected = true; }
    check(rejected && calls.filter(x => x === '/chain-f/run').length === before, 'CHANGED_PREVIEW');
    el('recalculate').click(); await wait(() => el('status').textContent === 'Fresh project and comparison retained.');
    const comparison = JSON.parse(el('comparison').textContent), fresh = el('fresh').value;
    const record = JSON.parse(fresh).revisions.at(-1).document.authoredRecords[0];
    check(comparison.sameInputs && comparison.sameValues && comparison.comparison === 'declared-values-match' &&
      comparison.parentProjectSHA256 === preview.projectSHA256 && record.case.source.studyId === id &&
      record.case.unreported.includes('prices') === unknown && !comparison.scientificQualification &&
      !comparison.importedAuthority && comparison.runtimeIdentity === 'not-pinned', 'RECALCULATION');
    cases.push({ study: id, unknown, comparison: comparison.comparison,
      parent: comparison.parentProjectSHA256, fresh: comparison.newProjectSHA256 });
  }
  const old = el('fresh').value;
  el('project').value = '{bad'; el('project').dispatchEvent(new Event('input'));
  check(el('recalculate').disabled, 'EDIT_INVALIDATES');
  el('prepare').click(); await wait(() => el('status').textContent.startsWith('Request rejected'));
  check(el('fresh').value === old && el('recalculate').disabled, 'BAD_PRESERVES');
  let rejected = false; try { await prepareChainFReplay(client, '{bad'); } catch { rejected = true; }
  check(rejected, 'MALFORMED');
  const container = document.createElement('section'); document.body.append(container);
  const mounted = mountChainF(container, client);
  const part = name => container.querySelector('[data-part="' + name + '"]');
  await wait(() => part('status').textContent === 'Source studies loaded.');
  part('run').click(); await wait(() => !part('prepare-replay').disabled);
  const before = calls.filter(x => x === '/chain-f/run').length;
  part('prepare-replay').click(); await wait(() => !part('run-replay').disabled);
  check(calls.filter(x => x === '/chain-f/run').length === before, 'VIEW_INSPECTION_EXECUTED');
  part('run-replay').click();
  await wait(() => part('replay-status').textContent === 'Fresh result compared. Original retained study is unchanged.');
  const viewComparison = JSON.parse(part('replay-comparison').textContent);
  check(viewComparison.sameInputs && viewComparison.sameValues &&
    viewComparison.versionBinding.protocol === 'chain-f-replay@2' && part('replay-project').value.length > 0, 'VIEW_REPLAY');
  mounted.dispose();
  report = { ok: true, cases, viewReplay: true, invalidPreserved: true, noRunDuringPreparation: true, changedPreviewRejected: true };
} catch { report = { ok: false, code: 'REPLAY_FIXTURE_FAILED' }; }
await fetch('/__fixture', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Fixture-Nonce': nonce },
  body: JSON.stringify(report) });
