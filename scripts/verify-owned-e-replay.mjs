// Hosted only. Real documented workbench, one authored NOMAD response, native IDB.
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
const profilePath = 'solver-pipeline/hosted-owned-e-replay/profile.json';
const profile = JSON.parse(readFileSync(profilePath, 'utf8'));
const pins = new Map();
for (const item of [...profile.files, ...profile.assets]) {
  check(!pins.has(item.path) && sha(readFileSync(item.path)) === item.sha256, 'SOURCE_PIN_' + item.path);
  pins.set(item.path, item.sha256);
}
const chrome = '/opt/google/chrome/google-chrome';
check(execFileSync(chrome, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim() ===
  'Google Chrome 158.0.8127.88', 'CHROME_IDENTITY');

// Forward same-origin requests. Only the declared NOMAD public-entry responses
// are substituted; no upstream source, credentials or rights are authenticated.
function providerFixture() {
  const forward = globalThis.fetch.bind(globalThis), calls = [];
  Object.defineProperty(globalThis, '__ownedParityCalls', { value: calls });
  // Delay only the return of a real digest used by comparison publication.
  const gate = { armed: false, entered: false, release: null };
  Object.defineProperty(globalThis, '__ownedReplayGate', { value: gate });
  const digest = crypto.subtle.digest.bind(crypto.subtle);
  crypto.subtle.digest = async (algorithm, data) => {
    const result = await digest(algorithm, data);
    if (gate.armed) {
      let value;
      try { value = JSON.parse(new TextDecoder().decode(data)); } catch {}
      if (value?.method === 'dataviewer-record-geometry@1' && value?.informationLoss?.startsWith('Periodic fractional coordinates')) {
        gate.armed = false;
        await new Promise(resolve => { gate.release = resolve; gate.entered = true; });
      }
    }
    return result;
  };
  globalThis.fetch = (input, init = {}) => {
    const url = new URL(typeof input === 'string' ? input : input.url, location.href);
    if (url.origin === location.origin) return forward(input, init);
    if (url.origin !== 'https://nomad-lab.eu' || init.method !== 'POST' ||
      init.credentials !== 'omit' || init.redirect !== 'error') throw Error('UNEXPECTED_EXTERNAL_FETCH');
    const body = JSON.parse(init.body), id = 'A'.repeat(20), upload = 'authored-upload-0';
    const hit = { entry_id: id, upload_id: upload, mainfile: 'authored-0',
      results: { material: { chemical_formula_hill: 'ZnO', chemical_formula_reduced: 'ZnO', nsites: 2 } } };
    if (url.pathname === '/prod/v1/api/v1/entries/query') {
      if (body.owner !== 'public' || (body.query.entry_id && body.query.entry_id !== id)) throw Error('ENTRY_SCOPE');
      calls.push(body.query.entry_id ? 'entry' : 'search');
      return Promise.resolve(Response.json({ data: [hit] }));
    }
    if (url.pathname !== '/prod/v1/api/v1/graph/query' || Object.keys(body.entries ?? {}).join() !== id)
      throw Error('GRAPH_SCOPE');
    calls.push('graph');
    const optimade = { chemical_formula_reduced: 'ZnO', chemical_formula_descriptive: 'ZnO', nsites: 2,
      lattice_vectors: [[4,0,0],[0,5,0],[0,0,6]], dimension_types: [1,1,1],
      cartesian_site_positions: [[0,0,0],[1.25,1.5,2]], species_at_sites: ['Zn','O'],
      species: ['Zn','O'].map(name => ({ name, chemical_symbols: [name], concentration: [1] })) };
    return Promise.resolve(Response.json({ entries: { [id]: { archive: {
      metadata: { entry_id: id, upload_id: upload, license: 'CC BY 4.0', optimade } } } } }));
  };
}

async function initial() {
  const check = (value, code) => { if (!value) throw Error(code); };
  const el = id => { const node = document.getElementById(id); check(node, 'MISSING_' + id); return node; };
  const text = id => el(id).textContent;
  const wait = async test => { const end = performance.now() + 15000;
    while (!test()) { check(performance.now() < end, 'INITIAL_TIMEOUT'); await new Promise(r => setTimeout(r, 25)); } };
  await wait(() => document.getElementById('workbench-chain-e-nomad-search') &&
    document.getElementById('workbench-chain-f-status')?.textContent.startsWith('Source studies loaded.'));
  check(location.pathname === '/crystal-developer/' && text('project-state').startsWith('No project open.'), 'APP');
  el('title').value = 'Authored E version binding'; el('create').click();
  await wait(() => text('project-state').includes('indexeddb'));
  const id = el('project-id').value, p = name => el('workbench-chain-e-' + name);
  p('nomad-query').value = 'ZnO'; p('nomad-search').click();
  await wait(() => p('nomad-results').options.length === 1);
  p('nomad-load').click(); await wait(() => !p('nomad-save').disabled);
  p('nomad-save').click(); await wait(() => p('nomad-status').textContent.startsWith('Source retained.'));
  check(text('project-state').includes('revision 2') && p('nomad-saved').options.length === 1, 'SOURCE_SAVED');
  p('h').value = '1'; p('k').value = '0'; p('l').value = '0'; p('nomad-run').click();
  await wait(() => p('status').textContent.startsWith('Native chain completed'));
  const plane = JSON.parse(p('plane').textContent), mapping = JSON.parse(p('mapping').textContent);
  const source = JSON.parse(p('source').textContent);
  check(Math.abs(plane.dSpacingAngstrom - 4) <= 1e-10 && mapping.periodicAxes.join() === '1,1,1' &&
    mapping.mapping.map(x => x.element).join() === 'Zn,O' &&
    source.retainedSource.rights.status === 'source-declared-rights-not-independently-verified' &&
    source.retainedSource.upstreamRawBodySHA256 === null, 'SOURCE_GEOMETRY');
  p('export').click(); await wait(() => p('package').value.length > 0);
  const portableText = p('package').value, portable = JSON.parse(portableText);
  const result = portable.revisions.at(-1).document.authoredRecords[0].result;
  // The existing portable retention service creates the legacy unpinned shape
  // from the actual exported result. It is never assigned a build retroactively.
  const { NativeIndexedDbProjectBackend } = await import('/crystal-developer/packages/projects/src/native-indexeddb.js');
  const { createOwnedProjectStore } = await import('/crystal-developer/packages/projects/src/owned-project-contracts.js');
  const { WorkbenchProjectSession } = await import('/crystal-developer/apps/headless/src/project-session.js');
  const { saveRetainedChainEvidence } = await import('/crystal-developer/apps/headless/src/retained-chain-evidence.js');
  const { sha256Text } = await import('/crystal-developer/packages/chains/src/sha256.js');
  const backend = new NativeIndexedDbProjectBackend();
  try {
    const store = createOwnedProjectStore(backend, { hash: sha256Text, timestamp: () => new Date().toISOString() });
    const state = await store.open(id);
    const session = await WorkbenchProjectSession.open(store, id, state.project.title, state.project.revisions.at(-1).document);
    const saved = await saveRetainedChainEvidence(session, 2, 'chain-e', portableText);
    check(saved.accepted === 'durable', 'LEGACY_SAVE');
  } finally { await backend.close(); }
  el('project-id').value = id; el('open').click();
  await wait(() => text('project-state').startsWith(id + ' · revision 3'));
  p('nomad-refresh').click(); await wait(() => p('nomad-saved').options.length === 1 && !p('nomad-run').disabled);
  p('nomad-run').click(); await wait(() => p('nomad-status').textContent.includes('Selected retained source used without a provider request.'));
  check(p('status').textContent.startsWith('Native chain completed'), 'FRESH_NATIVE_RUN');
  p('save-evidence').click(); await wait(() => p('status').textContent.startsWith('Native E evidence and build binding retained'));
  check(text('project-state').includes('revision 4') && text('project-state').includes('indexeddb') &&
    globalThis.__ownedParityCalls.length === 3, 'NATIVE_SAVE');
  globalThis.__ownedBeforeReload = true;
  return { id, result, source: source.retainedSource, providerCalls: globalThis.__ownedParityCalls.length };
}

async function replay(expected) {
  const check = (value, code) => { if (!value) throw Error(code); };
  const el = id => { const node = document.getElementById(id); check(node, 'MISSING_' + id); return node; };
  const text = id => el(id).textContent, p = name => el('workbench-chain-e-' + name);
  const wait = async (phase, test) => { const end = performance.now() + 15000;
    while (!test()) {
      if (performance.now() >= end) {
        // Report only bounded UI state. Do not print project, source or package content.
        const optional = name => document.getElementById('workbench-chain-e-' + name);
        const status = optional('status')?.textContent ?? '', replayStatus = optional('replay-status')?.textContent ?? '';
        const classify = value => ['Native chain completed.', 'Integrity checked.', 'Portable JSON ready in the text field.',
          'Running new study', 'New native result compared.', 'E replay evidence retained in ',
          'Selection rejected:', 'Saved source ', 'Validating the project-owned source.',
          'Fresh native input prepared.', 'Preparation rejected:', 'Recalculation rejected:',
          'Evidence save rejected:', 'Pending operation superseded.'].find(prefix => value.startsWith(prefix)) ?? 'other';
        throw Error('REPLAY_TIMEOUT_' + phase + ' status=' + classify(status) + ' replay=' + classify(replayStatus) +
          ' prepareDisabled=' + (optional('prepare-replay')?.disabled ?? 'missing') +
          ' runDisabled=' + (optional('run-replay')?.disabled ?? 'missing'));
      }
      await new Promise(r => setTimeout(r, 25));
    } };
  const { canonical } = await import('/crystal-developer/packages/imports/src/json.js');
  const same = (a,b) => canonical(a) === canonical(b);
  await wait('APP_READY', () => document.getElementById('workbench-chain-e-load-replay') &&
    document.getElementById('workbench-chain-f-status')?.textContent.startsWith('Source studies loaded.'));
  check(!globalThis.__ownedBeforeReload && text('project-state').startsWith('No project open.') &&
    globalThis.__ownedParityCalls.length === 0, 'FRESH_REALM');
  el('project-id').value = expected.id; el('open').click();
  await wait('PROJECT_OPEN', () => text('project-state').startsWith(expected.id + ' · revision 4') && text('project-state').includes('indexeddb'));
  el('inspect-chain-evidence').click(); await wait('EVIDENCE_LIST', () => el('retained-chain-select').options.length === 2);
  el('show-chain-package').click(); await wait('PACKAGE', () => el('retained-chain-package').value.length > 0);
  const legacyPackage = JSON.parse(el('retained-chain-package').value);
  const portable = legacyPackage.entries.find(row => row.id === 'project').data;
  p('package').value = portable; p('reopen').click();
  await wait('INERT_REOPEN', () => p('status').textContent.startsWith('Integrity checked.'));
  const priorIdentity = p('identity').textContent;
  check(priorIdentity.startsWith('Imported, integrity checked only') && p('save-evidence').disabled, 'PRIOR_INERT');
  p('load-replay').click(); await wait('LEGACY_REJECTION', () => p('replay-status').textContent.startsWith('Selection rejected:'));
  check(p('prepare-replay').disabled && p('run-replay').disabled, 'LEGACY_UNPINNED');
  el('retained-chain-select').selectedIndex = 1; el('retained-chain-select').dispatchEvent(new Event('change'));
  p('load-replay').click(); await wait('SOURCE_SELECTION', () => !p('prepare-replay').disabled);
  check(p('run-replay').disabled, 'PREPARE_REQUIRED');
  p('prepare-replay').click(); await wait('PREPARATION', () => !p('run-replay').disabled);
  globalThis.__ownedReplayGate.armed = true; p('run-replay').click();
  await wait('COMPARISON_GATE', () => globalThis.__ownedReplayGate.entered);
  p('cancel').click(); globalThis.__ownedReplayGate.release();
  await new Promise(resolve => setTimeout(resolve, 250));
  check(p('identity').textContent === priorIdentity && p('save-evidence').disabled && p('compare').disabled &&
    p('replay-comparison').textContent === 'No new calculation compared.', 'CANCEL_NO_PUBLICATION');
  p('export').click(); await wait('PRIOR_EXPORT', () => p('status').textContent.startsWith('Portable JSON ready in the text field.'));
  check(p('package').value === portable, 'CANCEL_EXPORT_UNCHANGED');
  p('run-replay').click(); await wait('NEW_COMPARISON', () => p('status').textContent.startsWith('New native result compared.'));
  const comparison = JSON.parse(p('replay-comparison').textContent);
  check(comparison.state === 'exact-binding-match' && comparison.next.referenceSHA256 === expected.source.recordSHA256 &&
    comparison.next.definitionSHA256 === expected.result.definitionSHA256 &&
    comparison.next.inputsSHA256 === expected.result.inputsSHA256 &&
    same(comparison.next.nodes.map(n => n.artifactSHA256), expected.result.results.map(n => n.artifact.sha256)), 'REPLAY_BINDING');
  p('save-evidence').click(); await wait('REPLAY_SAVE', () => p('status').textContent.startsWith('E replay evidence retained in '));
  check(text('project-state').includes('revision 5') && text('project-state').includes('indexeddb') &&
    globalThis.__ownedParityCalls.length === 0, 'REPLAY_SAVE');
  globalThis.__ownedBeforeSecondReload = true;
  return { comparison, providerCalls: 0, cancellationPreservedPrior: true };
}

async function inspectSaved(expected) {
  const check = (value, code) => { if (!value) throw Error(code); };
  const el = id => { const node = document.getElementById(id); check(node, 'MISSING_' + id); return node; };
  const text = id => el(id).textContent, p = name => el('workbench-chain-e-' + name);
  const wait = async test => { const end = performance.now() + 15000;
    while (!test()) { check(performance.now() < end, 'INSPECT_TIMEOUT'); await new Promise(r => setTimeout(r, 25)); } };
  await wait(() => document.getElementById('inspect-e-replay') && document.getElementById('workbench-chain-e-load-replay'));
  check(!globalThis.__ownedBeforeSecondReload && text('project-state').startsWith('No project open.') &&
    globalThis.__ownedParityCalls.length === 0, 'SECOND_REALM');
  el('project-id').value = expected.id; el('open').click();
  await wait(() => text('project-state').startsWith(expected.id + ' · revision 5') && text('project-state').includes('indexeddb'));
  el('inspect-e-replay').click(); await wait(() => text('retained-e-replay').startsWith('['));
  const receipts = JSON.parse(text('retained-e-replay'));
  check(receipts.length === 1 && receipts[0].trust === 'integrity-checked-untrusted' &&
    receipts[0].origin.id === expected.id && receipts[0].origin.revision === 4 &&
    receipts[0].comparison === 'exact-binding-match' && receipts[0].next.referenceSHA256 === expected.source.recordSHA256,
    'RECEIPT');
  el('inspect-chain-evidence').click(); await wait(() => el('retained-chain-select').options.length === 2);
  el('retained-chain-select').selectedIndex = 1; el('retained-chain-select').dispatchEvent(new Event('change'));
  el('show-chain-package').click(); await wait(() => el('retained-chain-package').value.length > 0);
  const pkg = JSON.parse(el('retained-chain-package').value), project = pkg.entries.find(e => e.id === 'project').data;
  p('package').value = project; p('reopen').click();
  await wait(() => p('status').textContent.startsWith('Integrity checked.'));
  check(p('identity').textContent.startsWith('Imported, integrity checked only') &&
    p('save-evidence').disabled && p('run-replay').disabled && p('compare').disabled &&
    globalThis.__ownedParityCalls.length === 0, 'INERT_REOPEN');
  const { NativeIndexedDbProjectBackend } = await import('/crystal-developer/packages/projects/src/native-indexeddb.js');
  const { createOwnedProjectStore } = await import('/crystal-developer/packages/projects/src/owned-project-contracts.js');
  const { WorkbenchProjectSession } = await import('/crystal-developer/apps/headless/src/project-session.js');
  const { readChainEReplaySource, readChainEReplayReceipts, saveChainENativeEvidence } = await import('/crystal-developer/apps/headless/src/chain-e-replay.js');
  const { canonical } = await import('/crystal-developer/packages/imports/src/json.js');
  const { sha256Text } = await import('/crystal-developer/packages/chains/src/sha256.js');
  const { workbenchBuildIdentity } = await import('/crystal-developer/apps/web/owned-workbench/assets.mjs');
  const backend = new NativeIndexedDbProjectBackend();
  try {
    const store = createOwnedProjectStore(backend, { hash: sha256Text, timestamp: () => new Date().toISOString() });
    const state = await store.open(expected.id);
    const session = await WorkbenchProjectSession.open(store, expected.id, state.project.title, state.project.revisions.at(-1).document);
    const valid = await readChainEReplaySource(session, 5, receipts[0].originalRecordSHA256, workbenchBuildIdentity);
    check(valid.build.sha256 === workbenchBuildIdentity.sha256, 'BUILD_BINDING');
    let rejected = false;
    try { await readChainEReplaySource(session, 5, receipts[0].originalRecordSHA256,
      { ...workbenchBuildIdentity, sha256: '0'.repeat(64) }); } catch { rejected = true; }
    check(rejected, 'CHANGED_BUILD');
    const copied = JSON.parse(project).revisions.at(-1).document.authoredRecords[0].result;
    let copiedRejected = false;
    try { await saveChainENativeEvidence(session, 5, copied, workbenchBuildIdentity, () => true); } catch { copiedRejected = true; }
    check(copiedRejected && session.state.project.revision === 5, 'COPIED_NATIVE_RESULT');
    const altered = structuredClone(state.project);
    const oldDoc = altered.revisions.find(row => row.revision === 4).document;
    oldDoc.authoredRecords = oldDoc.authoredRecords.filter(row => row.kind !== 'owned-chain-e-build-binding');
    let badBinding = false;
    try { await readChainEReplayReceipts({ state: { project: altered }, document: altered.revisions.at(-1).document }, 5); }
    catch { badBinding = true; }
    check(badBinding, 'MISSING_HISTORICAL_BUILD');
    const contradictory = structuredClone(state.project);
    const oldBinding = contradictory.revisions.find(row => row.revision === 4).document.authoredRecords
      .find(row => row.kind === 'owned-chain-e-build-binding');
    check(oldBinding, 'HISTORICAL_BUILD');
    oldBinding.build.sha256 = '0'.repeat(64);
    const reseal = async row => { const { sha256: _old, ...body } = row; row.sha256 = await sha256Text(canonical(body)); };
    await reseal(oldBinding);
    const receipt = contradictory.revisions.at(-1).document.authoredRecords.find(row => row.kind === 'retained-chain-e-replay');
    check(receipt, 'RECEIPT_COPY');
    receipt.originalBuildBindingSHA256 = oldBinding.sha256; await reseal(receipt);
    let contradictionRejected = false;
    try { await readChainEReplayReceipts({ state: { project: contradictory }, document: contradictory.revisions.at(-1).document }, 5); }
    catch { contradictionRejected = true; }
    check(contradictionRejected, 'RESEALED_BUILD_CONTRADICTION');
  } finally { await backend.close(); }
  return { comparison: receipts[0].comparison, trust: receipts[0].trust, build: workbenchBuildIdentity,
    receiptSHA256: receipts[0].sha256, providerCalls: globalThis.__ownedParityCalls.length };
}
const tempPrefix = 'owned-e-replay-';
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
  check(built.files === 167, 'BUILD_COUNT');
  const manifestBytes = readFileSync(join(built.output, 'workbench-build.json'));
  check(sha(manifestBytes) === built.manifestSHA256, 'BUILD_MANIFEST');
  const manifest = JSON.parse(manifestBytes), identity = manifest.identityInputs;
  check(identity.format === 'owned-workbench-build@1' && identity.nodeVersion === process.version &&
    identity.builderSHA256 === sha(readFileSync('scripts/build-owned-workbench.mjs')) &&
    manifest.files.length === 166 && identity.files.length === 165, 'BUILD_IDENTITY_INPUTS');
  for (const file of manifest.files) {
    const bytes = readFileSync(join(built.output, file.path));
    check(bytes.length === file.bytes && sha(bytes) === file.sha256, 'BUILD_OUTPUT_' + file.path);
  }
  for (const file of identity.files) {
    const found = manifest.files.find(row => row.path === file.path);
    check(found && found.sha256 === file.sha256 && found.bytes === file.bytes, 'IDENTITY_FILE_' + file.path);
  }
  const generated = readFileSync(join(built.output, 'apps/web/owned-workbench/assets.mjs'), 'utf8');
  const firstLine = generated.slice(0, generated.indexOf('\n') + 1);
  const buildIdentity = { format: identity.format, sha256: sha(JSON.stringify(identity)) };
  check(sha(firstLine) === identity.packDeclarationSHA256 && generated === firstLine +
    'export const workbenchBuildIdentity = Object.freeze(' + JSON.stringify(buildIdentity) + ');\n', 'GENERATED_IDENTITY');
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
  check(ready.url === url && ready.files === 166 && ready.manifestSHA256 === built.manifestSHA256, 'SERVER_IDENTITY');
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
  check(first?.id?.startsWith('project:') && first.providerCalls === 3, 'INITIAL_HANDOFF');
  await reload('__ownedBeforeReload');
  const replayed = await evaluate(replay, first);
  check(replayed?.comparison?.state === 'exact-binding-match' && replayed.providerCalls === 0, 'REPLAY_HANDOFF');
  await reload('__ownedBeforeSecondReload');
  const inspected = await evaluate(inspectSaved, { id: first.id, source: first.source, replay: replayed });
  check(inspected?.comparison === 'exact-binding-match' && inspected.providerCalls === 0, 'INSPECT_HANDOFF');
  report = { sourceCommit: expected, probe, runId: process.env.GITHUB_RUN_ID, node: process.versions.node,
    image: process.env.ImageVersion, chrome: '158.0.8127.88', profileSHA256: sha(readFileSync(profilePath)),
    buildFiles: built.files, buildManifestSHA256: built.manifestSHA256, origin: url,
    replay: replayed, inspected, buildIdentity, authoredProviderCallsBeforeReload: first.providerCalls, tolerance: 1e-10 };
  console.log('OWNED_E_REPLAY_HANDOFF=' + JSON.stringify({ source: first.source, browserResult: first.result }));
} catch (error) {
  failure = error;
  console.error('OWNED_E_REPLAY_PRIMARY=' + String(error?.stack ?? error).slice(0, 2000));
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
  console.log('OWNED_E_REPLAY_CLEANUP=' + JSON.stringify(cleanup));
}
if (failure) throw failure;
check(cleanup.browserExitObserved && cleanup.browserGroup !== 'failed' && cleanup.serverExitObserved && cleanup.tempRemoved, 'CLEANUP');
console.log('OWNED_E_REPLAY_RESULT=' + JSON.stringify({ ...report, cleanup }));
