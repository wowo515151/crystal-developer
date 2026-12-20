// Hosted only. Real documented workbench, one authored PubChem response, native IDB.
import { createHash } from 'node:crypto';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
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
const profilePath = 'solver-pipeline/hosted-owned-d-command/profile.json';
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


  el('title').value = 'Authored D command project'; el('create').click();
  await wait(() => text('project-state').includes('indexeddb'));
  const id = el('project-id').value;
  check(id.startsWith('project:') && text('project-state').includes('revision 1'), 'CREATE_PROJECT');
  // Exercise the existing legacy writer with the actual exported result. It never assigns a build.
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
    const saved = await saveRetainedChainEvidence(session, 1, 'chain-d', project);
    check(saved.accepted === 'durable', 'LEGACY_SAVE');
  } finally { await backend.close(); }
  el('project-id').value = id; el('open').click();
  await wait(() => text('project-state').startsWith(id + ' · revision 2'));
  el('workbench-chain-d-save-evidence').click();
  await wait(() => text('workbench-chain-d-status').startsWith('Native D evidence and build binding retained'));
  check(text('project-state').includes('revision 3') && text('project-state').includes('indexeddb') &&
    globalThis.__ownedParityCalls.length === 1, 'NATIVE_SAVE');
  el('export-chain-project-text').click();
  await wait(() => el('retained-project-text').value.length > 0);
  const projectText = el('retained-project-text').value;
  const envelope = JSON.parse(projectText);
  check(envelope.runs.length === 0 && envelope.revisions.every(row => row.document.source.source === ''), 'DATA_ONLY');
  globalThis.__ownedBeforeReload = true;
  return { id, projectText, capture, browserResult, mapping, eigen: values('GNM positive eigenvalue'),
    fluctuations: values('GNM relative fluctuation site'), providerCalls: globalThis.__ownedParityCalls.length };
}

async function replay(expected) {
  const check = (value, code) => { if (!value) throw Error(code); };
  const el = id => { const node = document.getElementById(id); check(node, 'MISSING_' + id); return node; };
  const text = id => el(id).textContent, p = name => el('workbench-chain-d-' + name);
  const wait = async (phase, test) => { const end = performance.now() + 15000;
    while (!test()) { check(performance.now() < end, 'TIMEOUT_' + phase); await new Promise(r => setTimeout(r, 25)); } };
  await wait('APP', () => document.getElementById('workbench-chain-d-load-replay') &&
    document.getElementById('workbench-chain-f-status')?.textContent.startsWith('Source studies loaded.'));
  check(!globalThis.__ownedBeforeReload && text('project-state').startsWith('No project open.') &&
    globalThis.__ownedParityCalls.length === 0, 'FRESH_REALM');
  el('project-id').value = expected.id; el('open').click();
  await wait('OPEN', () => text('project-state').startsWith(expected.id + ' · revision 3') && text('project-state').includes('indexeddb'));
  // Validate the same stored record with the actual build, then reject a different build.
  const { NativeIndexedDbProjectBackend } = await import('/crystal-developer/packages/projects/src/native-indexeddb.js');
  const { createOwnedProjectStore } = await import('/crystal-developer/packages/projects/src/owned-project-contracts.js');
  const { WorkbenchProjectSession } = await import('/crystal-developer/apps/headless/src/project-session.js');
  const { readChainDReplaySource } = await import('/crystal-developer/apps/headless/src/chain-d-replay.js');
  const { sha256Text } = await import('/crystal-developer/packages/chains/src/sha256.js');
  const { workbenchBuildIdentity } = await import('/crystal-developer/apps/web/owned-workbench/assets.mjs');
  const backend = new NativeIndexedDbProjectBackend();
  try {
    const store = createOwnedProjectStore(backend, { hash: sha256Text, timestamp: () => new Date().toISOString() });
    const state = await store.open(expected.id);
    const session = await WorkbenchProjectSession.open(store, expected.id, state.project.title, state.project.revisions.at(-1).document);
    await readChainDReplaySource(session, 3, expected.native, workbenchBuildIdentity);
    let rejected = false;
    try { await readChainDReplaySource(session, 3, expected.native, { ...workbenchBuildIdentity, sha256: '0'.repeat(64) }); }
    catch { rejected = true; }
    check(rejected, 'WRONG_BUILD');
  } finally { await backend.close(); }
  el('inspect-chain-evidence').click();
  await wait('LIST', () => el('retained-chain-select').options.length === 2);
  const select = el('retained-chain-select');
  const choose = digest => {
    const option = [...select.options].find(row => row.textContent.includes(digest));
    check(option, 'RECORD_SELECTION'); select.value = option.value; select.dispatchEvent(new Event('change'));
  };
  choose(expected.legacy); p('load-replay').click();
  await wait('LEGACY', () => p('replay-status').textContent.startsWith('Selection rejected:'));
  check(p('prepare-replay').disabled && p('run-replay').disabled, 'LEGACY_UNPINNED');
  choose(expected.native); p('load-replay').click();
  await wait('SELECT', () => !p('prepare-replay').disabled);
  check(p('run-replay').disabled, 'PREPARE_REQUIRED');
  p('prepare-replay').click(); await wait('PREPARE', () => !p('run-replay').disabled);
  p('run-replay').click(); await wait('RUN', () => p('status').textContent.startsWith('New native result retained.'));
  const comparison = JSON.parse(p('replay-comparison').textContent);
  check(comparison.state === 'exact-binding-match', 'COMPARISON');
  p('save-evidence').click();
  await wait('SAVE', () => p('status').textContent.startsWith('Replay evidence retained in '));
  check(text('project-state').includes('revision 4') && globalThis.__ownedParityCalls.length === 0, 'REPLAY_SAVE');
  el('inspect-d-replay').click(); await wait('RECEIPT', () => text('retained-d-replay').startsWith('['));
  const receipts = JSON.parse(text('retained-d-replay'));
  check(receipts.length === 1 && receipts[0].version === 2 && receipts[0].trust === 'integrity-checked-untrusted' &&
    receipts[0].originalRecordSHA256 === expected.native, 'RECEIPT');
  return { comparison, receiptSHA256: receipts[0].sha256, providerCalls: globalThis.__ownedParityCalls.length };
}
const tempPrefix = 'owned-d-command-';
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
  check(built.files === 169, 'BUILD_COUNT');
  const manifestBytes = readFileSync(join(built.output, 'workbench-build.json'));
  check(sha(manifestBytes) === built.manifestSHA256, 'BUILD_MANIFEST');
  const manifest = JSON.parse(manifestBytes), identity = manifest.identityInputs;
  check(identity.format === 'owned-workbench-build@1' && identity.nodeVersion === process.version &&
    identity.builderSHA256 === sha(readFileSync('scripts/build-owned-workbench.mjs')) &&
    manifest.files.length === 168 && identity.files.length === 167, 'BUILD_IDENTITY_INPUTS');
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
  check(buildIdentity.sha256 === 'd8f9e92d761f5a2cd08c6595f422303506ca89847af0a32a5dfe11e165c4e322', 'BUILD_IDENTITY');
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
  check(ready.url === url && ready.files === 168 && ready.manifestSHA256 === built.manifestSHA256, 'SERVER_IDENTITY');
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
  const first = await evaluate(initial);
  check(first?.id?.startsWith('project:') && first.providerCalls === 1, 'BROWSER_HANDOFF');
  const envelope = JSON.parse(first.projectText);
  check(envelope.id === first.id && envelope.runs.length === 0 &&
    envelope.revisions.every(row => row.document.source.source === ''), 'DATA_ONLY_FIXTURE');
  const document = envelope.revisions.at(-1).document;
  const records = document.authoredRecords.filter(row => row.kind === 'retained-chain-evidence' && row.owner === 'chain-d');
  const bindings = document.authoredRecords.filter(row => row.kind === 'owned-chain-d-build-binding');
  check(records.length === 2 && bindings.length === 1 && records[0].sha256 !== records[1].sha256 &&
    bindings[0].evidenceSHA256 === records[1].sha256, 'LEGACY_COEXISTENCE');
  const record = records[1], pkg = JSON.parse(record.packageText);
  const portable = pkg.entries.find(row => row.id === 'project').data;
  const result = JSON.parse(portable).revisions.at(-1).document.authoredRecords[0].result;
  check(isDeepStrictEqual(result, first.browserResult) && isDeepStrictEqual(result.inputs.record.capture, first.capture), 'BROWSER_SOURCE');
  const invoke = (op, digest, input) => spawnSync(process.execPath,
    [join(built.output, 'apps/headless/commands/chain-d-replay.mjs'), op, digest],
    { input, encoding: 'utf8', timeout: 65000, maxBuffer: 18 * 1024 * 1024 });
  const success = (child, phase) => {
    check(child.status === 0 && !child.error, phase + '_EXIT_' + child.status + '_' + String(child.stderr).slice(0,120));
    return JSON.parse(child.stdout);
  };
  const inspected = success(invoke('inspect', record.sha256, first.projectText), 'INSPECT');
  check(inspected.trust === 'integrity-checked-untrusted' && inspected.storage === 'memory-only' &&
    inspected.fetchPolicy === 'deny-all-fetch' && inspected.fetchAttempts === 0 &&
    isDeepStrictEqual(inspected.build, buildIdentity) && inspected.definitionSHA256 === result.definitionSHA256 &&
    inspected.inputsSHA256 === result.inputsSHA256, 'INSPECT_BINDING');
  const reject = (child, code) => check(child.status !== 0 && String(child.stderr).includes(code), 'EXPECTED_' + code);
  reject(invoke('inspect', records[0].sha256, first.projectText), 'CHAIN_D_COMMAND_REJECTED');
  reject(invoke('inspect', '0'.repeat(64), first.projectText), 'CHAIN_D_COMMAND_REJECTED');
  reject(invoke('inspect', record.sha256, ' '.repeat(8 * 1024 * 1024 + 1)), 'PROJECT_BYTE_LIMIT');
  const native = success(invoke('recalculate', record.sha256, first.projectText), 'RECALCULATE');
  check(native.comparison.state === 'exact-binding-match' && native.save === 'unsaved-memory' &&
    native.fetchPolicy === 'deny-all-fetch' && native.fetchAttempts === 0 && native.receipts.length === 1 &&
    native.receipts[0].version === 2 && native.receipts[0].trust === 'integrity-checked-untrusted', 'NATIVE_REPLAY');
  const output = JSON.parse(native.projectText);
  check(output.id === envelope.id && output.revision === envelope.revision + 1 &&
    isDeepStrictEqual(output.revisions.slice(0, envelope.revisions.length), envelope.revisions), 'ORIGINALS');
  const reopened = success(invoke('inspect', record.sha256, native.projectText), 'REOPEN');
  check(reopened.container.revision === output.revision && reopened.fetchAttempts === 0 && reopened.trust === 'integrity-checked-untrusted', 'REOPEN');
  await command('Page.reload', { ignoreCache: true });
  let fresh = false;
  for (let i=0; i<100; i++) {
    try {
      const state = await command('Runtime.evaluate', { expression: 'location.href === ' + JSON.stringify(url) +
        ' && globalThis.__ownedBeforeReload !== true && document.readyState === "complete"', returnByValue: true });
      if (state.result.value === true) { fresh = true; break; }
    } catch {}
    await sleep(100);
  }
  check(fresh, 'RELOAD');
  const ui = await evaluate(replay, { id: first.id, legacy: records[0].sha256, native: record.sha256 });
  check(ui.providerCalls === 0 && isDeepStrictEqual(ui.comparison, native.comparison), 'UI_NATIVE_PARITY');
  report = { sourceCommit: expected, probe, runId: process.env.GITHUB_RUN_ID, node: process.versions.node,
    image: process.env.ImageVersion, chrome: '158.0.8127.88', profileSHA256: sha(readFileSync(profilePath)),
    buildFiles: built.files, buildManifestSHA256: built.manifestSHA256, buildIdentity, origin: url,
    project: { id: first.id, originalRevision: envelope.revision, nextRevision: output.revision,
      originalSHA256: sha(first.projectText), nextSHA256: sha(native.projectText), sourceProgramTextEmpty: true,
      legacyRecordSHA256: records[0].sha256, recordSHA256: record.sha256, packageSHA256: record.packageSHA256 },
    comparison: native.comparison, receiptSHA256: native.receipts[0].sha256, uiReceiptSHA256: ui.receiptSHA256,
    captureSHA256: first.capture.sha256, mapping: first.mapping, eigen: first.eigen, fluctuations: first.fluctuations,
    tolerance: 1e-10, providerCallsBeforeReload: first.providerCalls, providerCallsAfterReload: ui.providerCalls,
    commandFetchPolicy: native.fetchPolicy, commandFetchAttempts: [inspected.fetchAttempts, native.fetchAttempts, reopened.fetchAttempts],
    originalRevisionsPreserved: true, legacyUnpinnedRejected: true, unknownRecordRejected: true, oversizedRejected: true,
    inertReinspection: reopened.trust, uiNativeParity: true };

} catch (error) {
  failure = error;
  console.error('OWNED_D_COMMAND_PRIMARY=' + String(error?.stack ?? error).slice(0, 2000));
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
  console.log('OWNED_D_COMMAND_CLEANUP=' + JSON.stringify(cleanup));
}
if (failure) throw failure;
check(cleanup.browserExitObserved && cleanup.browserGroup !== 'failed' && cleanup.serverExitObserved && cleanup.tempRemoved, 'CLEANUP');
console.log('OWNED_D_COMMAND_RESULT=' + JSON.stringify({ ...report, cleanup }));
