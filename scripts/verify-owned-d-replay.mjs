// Hosted only. Drive the documented application through its real controls.
import { createHash } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';
import { ownedWorkbenchPort } from './serve-owned-workbench.mjs';

const check = (value, code) => { if (!value) throw Error(code); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
  /^[0-9a-f]{40}$/.test(expected) && process.env.GITHUB_SHA === expected &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(probe) &&
  process.env.GITHUB_RUN_ATTEMPT === '1' && process.versions.node === '24.22.3' &&
  process.env.ImageVersion === '20261129.29.1', 'HOST_IDENTITY');
const profilePath = 'solver-pipeline/hosted-owned-d-replay/profile.json';
const profile = JSON.parse(readFileSync(profilePath, 'utf8'));
const pins = new Map();
for (const item of [...profile.files, ...profile.assets]) {
  check(!pins.has(item.path) && sha(readFileSync(item.path)) === item.sha256, 'SOURCE_PIN_' + item.path);
  pins.set(item.path, item.sha256);
}
const chrome = '/opt/google/chrome/google-chrome';
check(execFileSync(chrome, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim() ===
  'Google Chrome 158.0.8127.88', 'CHROME_IDENTITY');

// Only this one authored provider response is substituted. All other local fetches
// are forwarded unchanged to the real server. External requests fail closed.
function providerFixture() {
  const forward = globalThis.fetch.bind(globalThis), calls = [];
  Object.defineProperty(globalThis, '__ownedParityCalls', { value: calls });
  // Forward the real digest unchanged; hold only the completed projection-receipt
  // digest during the explicitly armed comparison-publication test.
  const gate = { armed: false, entered: false, release: null };
  Object.defineProperty(globalThis, '__ownedReplayGate', { value: gate });
  const digest = crypto.subtle.digest.bind(crypto.subtle);
  crypto.subtle.digest = async (algorithm, data) => {
    const result = await digest(algorithm, data);
    if (gate.armed) {
      let value;
      try { value = JSON.parse(new TextDecoder().decode(data)); } catch {}
      if (value?.captureTextSHA256 && value?.methodContractSHA256 && value?.projectionVersion && value?.informationLoss) {
        gate.armed = false;
        await new Promise(resolve => { gate.release = resolve; gate.entered = true; });
      }
    }
    return result;
  };
  globalThis.fetch = (input, init) => {
    const url = new URL(typeof input === 'string' ? input : input.url, location.href);
    if (url.origin === location.origin) return forward(input, init);
    if (url.href !== 'https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/11/SDF?record_type=3d')
      throw Error('UNEXPECTED_EXTERNAL_FETCH');
    calls.push(url.href);
    const atoms = [0,1,2].map(x => [x,0,0].map(v => v.toFixed(4).padStart(10)).join('') + ' C');
    const sdf = ['11','Authored line 3D','','  3  0  0  0  0  0            999 V2000', ...atoms,
      'M  END','> <PUBCHEM_COMPOUND_CID>','11','','$$$$',''].join('\n');
    return Promise.resolve(new Response(sdf, { status: 200, headers: { 'Content-Type': 'chemical/x-mdl-sdfile' } }));
  };
}

// Evaluated on the actual page after navigation. No mount or private state is replaced.
async function initial() {
  const check = (value, code) => { if (!value) throw Error(code); };
  const el = id => { const node = document.getElementById(id); check(node, 'MISSING_' + id); return node; };
  const wait = async predicate => {
    const until = performance.now() + 15000;
    while (!predicate()) { check(performance.now() < until, 'UI_TIMEOUT'); await new Promise(r => setTimeout(r, 25)); }
  };
  const text = id => el(id).textContent;
  const digest = async text => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))),
    b => b.toString(16).padStart(2, '0')).join('');
  await wait(() => document.getElementById('workbench-chain-d-run') &&
    document.getElementById('workbench-chain-f-status')?.textContent.startsWith('Source studies loaded.'));
  check(location.pathname === '/crystal-developer/' && text('project-state').startsWith('No project open.'), 'APP_IDENTITY');
  el('molecule-query').value = '11'; el('molecule-search').click();
  await wait(() => el('molecule-result').options.length === 1 && !el('molecule-search').disabled);
  check(el('molecule-result').value === '11', 'SEARCH_SELECTION');
  el('molecule-result').value = '11'; el('molecule-result').dispatchEvent(new Event('change'));
  el('molecule-load').click();
  await wait(() => !el('chain-a-use').disabled);
  const sdf = text('molecule-raw');
  check(sdf.includes('Authored line 3D') && text('molecule-data').includes('Embedded CID matches'), 'RETRIEVED_SDF');
  el('chain-a-use').click();
  await wait(() => el('workbench-chain-d-capture-cid').options.length === 1);
  check(el('workbench-chain-d-capture-cid').value === '11', 'CAPTURE_SELECTION');
  el('workbench-chain-d-prepare-capture').click();
  await wait(() => text('workbench-chain-d-capture-status').startsWith('Prepared CID 11'));
  el('workbench-chain-d-sites').value = 'C3,C2,C1';
  el('workbench-chain-d-cutoff').value = '2'; el('workbench-chain-d-modes').value = '2';
  el('workbench-chain-d-run-capture').click();
  await wait(() => text('workbench-chain-d-status').startsWith('Result retained.') ||
    text('workbench-chain-d-status').startsWith('Operation rejected:'));
  check(text('workbench-chain-d-status').startsWith('Result retained.'), 'D_RUN');
  const metrics = JSON.parse(text('workbench-chain-d-metrics'));
  const values = prefix => metrics.filter(m => m.label.startsWith(prefix)).map(m => m.value);
  const near = (a,b) => a.length === b.length && a.every((v,i) => Math.abs(v-b[i]) <= 1e-10);
  check(near(values('GNM positive eigenvalue'), [1,3]) &&
    near(values('GNM relative fluctuation site'), [5/9,2/9,5/9]), 'D_REFERENCE');
  const mapping = JSON.parse(text('workbench-chain-d-mapping')).mapping;
  check(JSON.stringify(mapping.map(m => [m.sourceId,m.sourceIndex,m.modelIndex])) ===
    '[["C3",2,0],["C2",1,1],["C1",0,2]]', 'D_MAPPING');
  el('workbench-chain-d-export').click();
  await wait(() => text('workbench-chain-d-status') === 'Project JSON ready to copy.');
  const project = el('workbench-chain-d-project').value;
  const browserResult = JSON.parse(project).revisions.at(-1).document.authoredRecords[0].result;
  const { chainAView } = await import('/crystal-developer/apps/web/owned-workbench/entry.mjs');
  const capture = chainAView.retainedCapture('11');
  check(capture.sdf === sdf && JSON.stringify(browserResult.inputs.record.capture) === JSON.stringify(capture) &&
    await digest(sdf) === capture.sha256 && text('workbench-chain-d-capture-status').includes(capture.sha256), 'CAPTURE_BINDING');


  el('title').value = 'Authored retained D'; el('create').click();
  await wait(() => text('project-state').includes('indexeddb'));
  const id = el('project-id').value;
  check(id.startsWith('project:') && text('project-state').includes('revision 1'), 'CREATE_PROJECT');
  el('workbench-chain-d-save-evidence').click();
  await wait(() => text('workbench-chain-d-status').startsWith('Evidence retained in ' + id));
  check(text('project-state').includes('revision 2') && text('project-state').includes('indexeddb') &&
    text('workbench-chain-d-status').includes('durable'), 'SAVE_INDEXEDDB');
  check(globalThis.__ownedParityCalls.length === 1, 'PROVIDER_COUNT');
  globalThis.__ownedBeforeReload = true;
  return { id, capture, browserResult, mapping, eigen: values('GNM positive eigenvalue'),
    fluctuations: values('GNM relative fluctuation site'), providerCalls: globalThis.__ownedParityCalls.length };
}


// Drive the actual saved-source selection, preparation, execution and atomic save.
async function replay(expected) {
  const check = (value, code) => { if (!value) throw Error(code); };
  const el = id => { const node = document.getElementById(id); check(node, 'MISSING_' + id); return node; };
  const text = id => el(id).textContent;
  const wait = async predicate => {
    const until = performance.now() + 15000;
    while (!predicate()) { check(performance.now() < until, 'REPLAY_TIMEOUT'); await new Promise(r => setTimeout(r, 25)); }
  };
  const { canonical } = await import('/crystal-developer/packages/imports/src/json.js');
  const same = (a,b) => canonical(a) === canonical(b);
  await wait(() => document.getElementById('workbench-chain-d-run') &&
    document.getElementById('workbench-chain-f-status')?.textContent.startsWith('Source studies loaded.'));
  check(!globalThis.__ownedBeforeReload && text('project-state').startsWith('No project open.') &&
    globalThis.__ownedParityCalls.length === 0, 'FRESH_REALM');
  el('project-id').value = expected.id; el('open').click();
  await wait(() => text('project-state').startsWith(expected.id + ' \u00b7 revision 2') && text('project-state').includes('indexeddb'));
  el('inspect-chain-evidence').click();
  await wait(() => el('retained-chain-select').options.length === 1);
  const original = JSON.parse(text('retained-chain-data'))[0];
  check(original.owner === 'chain-d' && original.trust === 'integrity-checked-untrusted', 'ORIGINAL_TRUST');
  el('show-chain-package').click();
  await wait(() => el('retained-chain-package').value.length > 0);
  const originalPackage = el('retained-chain-package').value;
  const originalProject = JSON.parse(originalPackage).entries.find(e => e.id === 'project').data;
  const originalResult = JSON.parse(originalProject).revisions.at(-1).document.authoredRecords[0].result;
  check(same(originalResult, expected.browserResult), 'ORIGINAL_RESULT');
  check(el('workbench-chain-d-run-replay').disabled && el('workbench-chain-d-save-evidence').disabled &&
    el('workbench-chain-d-compare').disabled, 'INSPECTION_INERT');
  // Keep a real previously inspected result selected while a new comparison is held.
  el('workbench-chain-d-project').value = originalProject; el('workbench-chain-d-reopen').click();
  await wait(() => text('workbench-chain-d-status').startsWith('Imported evidence inspected.'));
  const priorIdentity = text('workbench-chain-d-identity');
  el('workbench-chain-d-export').click();
  await wait(() => text('workbench-chain-d-status') === 'Project JSON ready to copy.');
  check(el('workbench-chain-d-project').value === originalProject, 'PRIOR_EXPORT');
  el('workbench-chain-d-load-replay').click();
  await wait(() => text('workbench-chain-d-replay-status').startsWith('Saved CID 11'));
  check(!el('workbench-chain-d-prepare-replay').disabled && el('workbench-chain-d-run-replay').disabled &&
    el('workbench-chain-d-save-evidence').disabled, 'SELECTION_INERT');
  // Supersede an actual pending preparation by changing the selected source.
  el('workbench-chain-d-prepare-replay').click();
  el('retained-chain-select').selectedIndex = -1;
  el('retained-chain-select').dispatchEvent(new Event('change'));
  check(el('workbench-chain-d-run-replay').disabled, 'SUPERSEDED_PREPARE');
  el('retained-chain-select').value = '0'; el('retained-chain-select').dispatchEvent(new Event('change'));
  el('workbench-chain-d-load-replay').click();
  await wait(() => text('workbench-chain-d-replay-status').startsWith('Saved CID 11'));
  el('workbench-chain-d-prepare-replay').click();
  await wait(() => text('workbench-chain-d-replay-status').startsWith('Fresh capture prepared for CID 11'));
  check(!el('workbench-chain-d-run-replay').disabled && el('workbench-chain-d-save-evidence').disabled, 'PREPARED_NOT_RUN');
  globalThis.__ownedReplayGate.armed = true;
  el('workbench-chain-d-run-replay').click();
  await wait(() => globalThis.__ownedReplayGate.entered);
  el('workbench-chain-d-cancel').click();
  globalThis.__ownedReplayGate.release();
  await new Promise(resolve => setTimeout(resolve, 250));
  check(text('workbench-chain-d-identity') === priorIdentity && el('workbench-chain-d-save-evidence').disabled &&
    el('workbench-chain-d-compare').disabled, 'CANCELLED_COMPARISON_PRESERVES_PRIOR');
  el('workbench-chain-d-export').click();
  await wait(() => text('workbench-chain-d-status') === 'Project JSON ready to copy.');
  check(el('workbench-chain-d-project').value === originalProject, 'CANCELLED_EXPORT_UNCHANGED');
  el('workbench-chain-d-run-replay').click();
  await wait(() => text('workbench-chain-d-status').startsWith('New native result retained.') ||
    text('workbench-chain-d-status').startsWith('Operation rejected:'));
  check(text('workbench-chain-d-status').startsWith('New native result retained.'), 'NEW_RUN');
  const comparison = JSON.parse(text('workbench-chain-d-replay-comparison'));
  check(comparison.state === 'exact-binding-match' && same(comparison.old, comparison.next) &&
    comparison.old.captureSHA256 === expected.capture.sha256 &&
    comparison.old.definitionSHA256 === originalResult.definitionSHA256 &&
    comparison.old.inputsSHA256 === originalResult.inputsSHA256, 'REPLAY_BINDINGS');
  const metrics = JSON.parse(text('workbench-chain-d-metrics'));
  const values = prefix => metrics.filter(m => m.label.startsWith(prefix)).map(m => m.value);
  const near = (a,b) => a.length === b.length && a.every((v,i) => Math.abs(v-b[i]) <= 1e-10);
  check(near(values('GNM positive eigenvalue'), [1,3]) &&
    near(values('GNM relative fluctuation site'), [5/9,2/9,5/9]), 'REPLAY_REFERENCE');
  check(!el('workbench-chain-d-save-evidence').disabled && globalThis.__ownedParityCalls.length === 0, 'NO_REFETCH');
  // Exercise rejection at real validators using the actual opened IndexedDB project.
  el('retained-project-text').value = ''; el('export-chain-project-text').click();
  await wait(() => el('retained-project-text').value.length > 0);
  const project = JSON.parse(el('retained-project-text').value);
  const raw = project.revisions.at(-1).document.authoredRecords.find(r => r.kind === 'retained-chain-evidence');
  const { inspectRetainedChainEvidence } = await import('/crystal-developer/apps/headless/src/retained-chain-evidence.js');
  const { readChainDReplaySource, saveChainDReplay } = await import('/crystal-developer/apps/headless/src/chain-d-replay.js');
  const { prepareChainDAcquisition, runChainDAcquired, exportChainDAcquiredProject } =
    await import('/crystal-developer/packages/chains/src/chain-d-acquired.js');
  const { NativeIndexedDbProjectBackend } = await import('/crystal-developer/packages/projects/src/native-indexeddb.js');
  const { createOwnedProjectStore } = await import('/crystal-developer/packages/projects/src/owned-project-contracts.js');
  const { WorkbenchProjectSession } = await import('/crystal-developer/apps/headless/src/project-session.js');
  const { sha256Text } = await import('/crystal-developer/packages/chains/src/sha256.js');
  const rejects = async work => { try { await work(); return false; } catch { return true; } };
  const seal = async value => {
    const { sha256: _old, ...body } = value;
    return { ...body, sha256: await sha256Text(canonical(body)) };
  };
  const wrongOwner = await seal({ ...raw, owner: 'chain-e' });
  const changedBinding = structuredClone(raw);
  changedBinding.binding.steps[0].receipt.methodContractSHA256 = '0'.repeat(64);
  const resealedBinding = await seal(changedBinding);
  check(await rejects(() => inspectRetainedChainEvidence(wrongOwner)) &&
    await rejects(() => inspectRetainedChainEvidence({ ...raw, version: 99 })) &&
    await rejects(() => inspectRetainedChainEvidence({ ...raw, sha256: '0'.repeat(64) })) &&
    await rejects(() => inspectRetainedChainEvidence(resealedBinding)), 'RECORD_NEGATIVES');
  check(await rejects(() => prepareChainDAcquisition({ ...expected.capture, sdf: 'x'.repeat(65537) })) &&
    await rejects(() => runChainDAcquired({ record: originalResult.inputs.record }, ['C3','C2','C1'], 2, 2)) &&
    await rejects(() => exportChainDAcquiredProject(originalResult)), 'NATIVE_AUTHORITY_NEGATIVES');
  const backend = new NativeIndexedDbProjectBackend();
  try {
    const store = createOwnedProjectStore(backend, { hash: sha256Text, timestamp: () => new Date().toISOString() });
    const state = await store.open(expected.id);
    const session = await WorkbenchProjectSession.open(store, expected.id, state.project.title, state.project.revisions.at(-1).document);
    const source = await readChainDReplaySource(session, 2, original.sha256);
    check(await rejects(() => readChainDReplaySource(session, 1, original.sha256)) &&
      await rejects(() => readChainDReplaySource(session, 2, '0'.repeat(64))) &&
      await rejects(() => saveChainDReplay(session, 2, source, originalResult)), 'STALE_FORGED');
  } finally { await backend.close(); }
  el('workbench-chain-d-save-evidence').click();
  await wait(() => text('workbench-chain-d-status').startsWith('Replay evidence retained in ' + expected.id));
  check(text('project-state').includes('revision 3') && text('project-state').includes('indexeddb') &&
    text('workbench-chain-d-status').includes('durable'), 'REPLAY_SAVE');
  check(globalThis.__ownedParityCalls.length === 0, 'NO_PROVIDER_AFTER_SAVE');
  globalThis.__ownedBeforeSecondReload = true;
  return { originalRecordSHA256: original.sha256, originalPackageSHA256: original.packageSHA256,
    comparison, comparisonCancellationPreservedPrior: true, providerCalls: 0 };
}

// Inspect the persisted sidecar after a second fresh page realm. No run is invoked.
async function inspectSaved(expected) {
  const check = (value, code) => { if (!value) throw Error(code); };
  const el = id => { const node = document.getElementById(id); check(node, 'MISSING_' + id); return node; };
  const text = id => el(id).textContent;
  const wait = async predicate => {
    const until = performance.now() + 15000;
    while (!predicate()) { check(performance.now() < until, 'INSPECT_TIMEOUT'); await new Promise(r => setTimeout(r, 25)); }
  };
  await wait(() => document.getElementById('workbench-chain-d-run') &&
    document.getElementById('workbench-chain-f-status')?.textContent.startsWith('Source studies loaded.'));
  check(!globalThis.__ownedBeforeSecondReload && globalThis.__ownedParityCalls.length === 0 &&
    text('project-state').startsWith('No project open.'), 'SECOND_FRESH_REALM');
  el('project-id').value = expected.id; el('open').click();
  await wait(() => text('project-state').startsWith(expected.id + ' \u00b7 revision 3') && text('project-state').includes('indexeddb'));
  el('inspect-d-replay').click();
  await wait(() => text('retained-d-replay').startsWith('['));
  const receipts = JSON.parse(text('retained-d-replay'));
  check(receipts.length === 1 && receipts[0].trust === 'integrity-checked-untrusted' &&
    receipts[0].origin.id === expected.id && receipts[0].origin.revision === 2 &&
    receipts[0].originalRecordSHA256 === expected.replay.originalRecordSHA256 &&
    receipts[0].originalPackageSHA256 === expected.replay.originalPackageSHA256 &&
    receipts[0].comparison === 'exact-binding-match', 'RECEIPT_BINDING');
  el('inspect-chain-evidence').click();
  await wait(() => el('retained-chain-select').options.length === 1);
  check(JSON.parse(text('retained-chain-data'))[0].sha256 === expected.replay.originalRecordSHA256, 'ORIGINAL_PRESERVED');
  el('show-chain-package').click();
  await wait(() => el('retained-chain-package').value.length > 0);
  const pkg = JSON.parse(el('retained-chain-package').value);
  const project = pkg.entries.find(e => e.id === 'project').data;
  el('workbench-chain-d-project').value = project; el('workbench-chain-d-reopen').click();
  await wait(() => text('workbench-chain-d-status').startsWith('Imported evidence inspected.'));
  check(text('workbench-chain-d-identity').startsWith('Imported, untrusted') &&
    el('workbench-chain-d-run-replay').disabled && el('workbench-chain-d-compare').disabled &&
    el('workbench-chain-d-save-evidence').disabled && !el('workbench-chain-d-run').disabled &&
    globalThis.__ownedParityCalls.length === 0, 'INERT_REOPEN');
  // Pure-data reader fixtures only. Keep the actual historical revisions and
  // evidence intact in IndexedDB; mutate isolated copies of the opened project.
  const { readChainDReplayReceipts } = await import('/crystal-developer/apps/headless/src/chain-d-replay.js');
  const { NativeIndexedDbProjectBackend } = await import('/crystal-developer/packages/projects/src/native-indexeddb.js');
  const { createOwnedProjectStore } = await import('/crystal-developer/packages/projects/src/owned-project-contracts.js');
  const { sha256Text } = await import('/crystal-developer/packages/chains/src/sha256.js');
  const { canonical } = await import('/crystal-developer/packages/imports/src/json.js');
  const backend = new NativeIndexedDbProjectBackend();
  let retained;
  try {
    const store = createOwnedProjectStore(backend, { hash: sha256Text, timestamp: () => new Date().toISOString() });
    retained = (await store.open(expected.id)).project;
  } finally { await backend.close(); }
  const reader = project => ({ state: { project }, document: project.revisions.at(-1).document });
  const receiptIn = project => project.revisions.at(-1).document.authoredRecords.find(row => row.kind === 'retained-chain-d-replay');
  const rejects = async work => { try { await work(); return false; } catch { return true; } };
  const reseal = async row => { const { sha256: _old, ...body } = row; row.sha256 = await sha256Text(canonical(body)); };
  check((await readChainDReplayReceipts(reader(retained), 3))[0].sha256 === receipts[0].sha256, 'SIDECAR_CONTROL');
  const wrongVersion = structuredClone(retained); receiptIn(wrongVersion).version = 99; await reseal(receiptIn(wrongVersion));
  const badDigest = structuredClone(retained); receiptIn(badDigest).sha256 = '0'.repeat(64);
  const contradiction = structuredClone(retained);
  receiptIn(contradiction).next.nodes[0].artifactSHA256 = '0'.repeat(64);
  await reseal(receiptIn(contradiction));
  check(await rejects(() => readChainDReplayReceipts(reader(wrongVersion), 3)), 'SIDECAR_VERSION');
  check(await rejects(() => readChainDReplayReceipts(reader(badDigest), 3)), 'SIDECAR_DIGEST');
  check(await rejects(() => readChainDReplayReceipts(reader(contradiction), 3)), 'SIDECAR_RESEALED_BINDING');
  check(globalThis.__ownedParityCalls.length === 0, 'SIDECAR_NO_PROVIDER');
  return { receiptSHA256: receipts[0].sha256, comparison: receipts[0].comparison,
    evidenceDisposition: receipts[0].evidenceDisposition, trust: receipts[0].trust,
    originalRecordSHA256: receipts[0].originalRecordSHA256, newRecordSHA256: receipts[0].newRecordSHA256,
    sidecarPureDataNegatives: ['wrong-version','bad-digest','resealed-next-artifact'],
    providerCalls: globalThis.__ownedParityCalls.length };
}
const tempPrefix = 'owned-d-replay-';
const temp = mkdtempSync(join(process.env.RUNNER_TEMP, tempPrefix));
const cleanup = { browserExitObserved: false, serverExitObserved: false, tempRemoved: false };
let browser, server, socket, report, failure;
const waitExit = child => new Promise(resolve => {
  if (!child || child.exitCode !== null || child.signalCode !== null) { resolve(true); return; }
  const timer = setTimeout(() => resolve(false), 3000);
  child.once('exit', () => { clearTimeout(timer); resolve(true); });
});
try {
  const built = buildOwnedWorkbench(join(temp, 'build'));
  check(built.files === 166 && built.manifestSHA256 ===
    '0a7ff3b765258cec732d87d45966ac91d3c0e14bea546805ae6f9658db3a3ec4', 'BUILD_IDENTITY');
  const url = 'http://127.0.0.1:' + ownedWorkbenchPort + '/crystal-developer/';
  server = spawn(process.execPath, ['scripts/serve-owned-workbench.mjs', built.output, built.manifestSHA256],
    { stdio: ['ignore','pipe','pipe'] });
  const ready = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('SERVER_TIMEOUT')), 5000); let text = '';
    server.once('error', error => { clearTimeout(timer); reject(error); });
    server.once('exit', () => { clearTimeout(timer); reject(Error('SERVER_EXIT')); });
    server.stdout.on('data', chunk => { text += chunk; if (text.includes('\n')) {
      clearTimeout(timer); try { resolve(JSON.parse(text.trim())); } catch (error) { reject(error); }
    } });
  });
  check(ready.url === url && ready.files === 165 && ready.manifestSHA256 === built.manifestSHA256, 'SERVER_IDENTITY');
  const userData = join(temp, 'chrome');
  browser = spawn(chrome, ['--headless','--no-first-run','--no-default-browser-check','--disable-background-networking',
    '--disable-component-update','--disable-sync','--disable-extensions','--disable-gpu',
    '--proxy-server=http://127.0.0.1:9','--proxy-bypass-list=127.0.0.1',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--remote-debugging-address=127.0.0.1',
    '--remote-debugging-port=0','--user-data-dir=' + userData,'about:blank'],
    { detached: true, stdio: ['ignore','ignore','pipe'] });
  let diagnostic = '';
  browser.stderr.on('data', chunk => { diagnostic = (diagnostic + chunk).slice(-4096); });
  let port;
  for (let i=0; i<100 && !port; i++) {
    check(browser.exitCode === null, 'CHROME_EXIT_' + browser.exitCode);
    try { port = Number(readFileSync(join(userData,'DevToolsActivePort'),'utf8').split('\n')[0]); } catch {}
    if (!port) await sleep(100);
  }
  check(Number.isInteger(port) && port > 0, /No usable sandbox|Failed to move to new namespace/i.test(diagnostic)
    ? 'CHROME_SANDBOX_UNAVAILABLE' : 'CDP_START_TIMEOUT');
  const endpoint = 'http://127.0.0.1:' + port;
  const pages = await fetch(endpoint + '/json/list').then(r => r.json());
  const page = pages.find(p => p.type === 'page' && p.url === 'about:blank');
  check(page?.webSocketDebuggerUrl?.startsWith('ws://127.0.0.1:' + port + '/'), 'CDP_PAGE');
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('CDP_OPEN_TIMEOUT')), 5000);
    socket.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
    socket.addEventListener('error', () => { clearTimeout(timer); reject(Error('CDP_SOCKET')); }, { once: true });
  });
  let id = 0;
  function command(method, params = {}) {
    const key = ++id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { socket.removeEventListener('message', receive); reject(Error('CDP_TIMEOUT_' + method)); }, 45000);
      function receive(event) {
        const packet = JSON.parse(String(event.data));
        if (packet.id !== key) return;
        clearTimeout(timer); socket.removeEventListener('message', receive);
        if (packet.error || packet.result?.exceptionDetails) reject(Error('CDP_ERROR_' + method + ' ' +
          String(packet.error?.message ?? packet.result.exceptionDetails.exception?.description ?? '').slice(0,300)));
        else resolve(packet.result);
      }
      socket.addEventListener('message', receive);
      socket.send(JSON.stringify({ id: key, method, params }));
    });
  }
  await command('Page.enable');
  await command('Page.addScriptToEvaluateOnNewDocument', { source: '(' + providerFixture.toString() + ')()' });
  await command('Page.navigate', { url });
  // Navigation may replace the execution context; wait for its load before evaluation.
  for (let i=0; i<100; i++) {
    try {
      const state = await command('Runtime.evaluate', { expression: 'location.href', returnByValue: true });
      if (state.result.value === url) break;
    } catch {}
    await sleep(100);
  }


  async function evaluate(fn, value) {
    const response = await command('Runtime.evaluate', { expression: '(' + fn.toString() + ')(' +
      (value === undefined ? '' : JSON.stringify(value)) + ')', awaitPromise: true, returnByValue: true });
    return response.result.value;
  }
  async function reload(marker) {
    await command('Page.reload', { ignoreCache: true });
    for (let i=0; i<100; i++) {
      try {
        const state = await command('Runtime.evaluate', { expression: 'location.href === ' + JSON.stringify(url) +
          ' && globalThis.' + marker + ' !== true && document.readyState === "complete"', returnByValue: true });
        if (state.result.value === true) return;
      } catch {}
      await sleep(100);
    }
    throw Error('RELOAD_TIMEOUT');
  }
  const first = await evaluate(initial);
  check(first?.id?.startsWith('project:') && first.providerCalls === 1, 'INITIAL_HANDOFF');
  await reload('__ownedBeforeReload');
  const replayed = await evaluate(replay, first);
  check(replayed?.comparison?.state === 'exact-binding-match' && replayed.providerCalls === 0, 'REPLAY_HANDOFF');
  await reload('__ownedBeforeSecondReload');
  const inspected = await evaluate(inspectSaved, { id: first.id, replay: replayed });
  check(inspected?.comparison === 'exact-binding-match' && inspected.providerCalls === 0, 'INSPECT_HANDOFF');
  report = { sourceCommit: expected, probe, runId: process.env.GITHUB_RUN_ID, node: process.versions.node,
    image: process.env.ImageVersion, chrome: '158.0.8127.88', profileSHA256: sha(readFileSync(profilePath)),
    buildFiles: built.files, buildManifestSHA256: built.manifestSHA256, origin: url,
    replay: replayed, inspected, mapping: first.mapping, eigen: first.eigen, fluctuations: first.fluctuations,
    authoredProviderCallsBeforeReload: first.providerCalls, tolerance: 1e-10 };
  console.log('OWNED_D_REPLAY_HANDOFF=' + JSON.stringify({ capture: first.capture, browserResult: first.browserResult }));
} catch (error) {
  failure = error;
  console.error('OWNED_D_REPLAY_PRIMARY=' + String(error?.stack ?? error).slice(0, 2000));
}
finally {
  socket?.close();
  if (browser?.pid) {
    try { process.kill(-browser.pid, 'SIGKILL'); cleanup.browserGroup = 'sent'; }
    catch (error) { cleanup.browserGroup = error.code === 'ESRCH' ? 'absent' : 'failed'; }
    cleanup.browserExitObserved = await waitExit(browser);
  }
  if (server) {
    if (server.exitCode === null && server.signalCode === null) server.kill('SIGTERM');
    cleanup.serverExitObserved = await waitExit(server);
    if (!cleanup.serverExitObserved) { server.kill('SIGKILL'); cleanup.serverExitObserved = await waitExit(server); }
  }
  const actual = realpathSync(temp), parent = realpathSync(process.env.RUNNER_TEMP);
  check(dirname(actual) === parent && actual.startsWith(resolve(parent, tempPrefix)), 'TEMP_CONTAINMENT');
  rmSync(actual, { recursive: true, force: true }); cleanup.tempRemoved = true;
  console.log('OWNED_D_REPLAY_CLEANUP=' + JSON.stringify(cleanup));
}
if (failure) throw failure;
check(cleanup.browserExitObserved && cleanup.browserGroup !== 'failed' && cleanup.serverExitObserved && cleanup.tempRemoved, 'CLEANUP');
console.log('OWNED_D_REPLAY_RESULT=' + JSON.stringify({ ...report, cleanup }));
