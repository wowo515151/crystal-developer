// Hosted only. Real documented workbench, one authored PubChem response, native IDB.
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
const profilePath = 'solver-pipeline/hosted-project-quota-browser/profile.json';
const profile = JSON.parse(readFileSync(profilePath, 'utf8'));
const pins = new Map();
for (const item of [...profile.files, ...profile.assets]) {
  check(!pins.has(item.path) && sha(readFileSync(item.path)) === item.sha256, 'SOURCE_PIN_' + item.path);
  pins.set(item.path, item.sha256);
}
const chrome = '/opt/google/chrome/google-chrome';
check(execFileSync(chrome, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim() ===
  'Google Chrome 158.0.8127.88', 'CHROME_IDENTITY');


async function baseline() {
  const check = (v, code) => { if (!v) throw Error(code); };
  const el = id => document.getElementById(id);
  const wait = async test => { const end = performance.now() + 15000;
    while (!test()) { check(performance.now() < end, 'UI_TIMEOUT'); await new Promise(r => setTimeout(r, 25)); } };
  const hash = async text => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text))),
    b => b.toString(16).padStart(2, '0')).join('');
  await wait(() => el('workbench-chain-f-status')?.textContent.startsWith('Source studies loaded.'));
  check(location.pathname === '/crystal-developer/' && el('project-state').textContent.startsWith('No project open.'), 'APP');
  el('title').value = 'Authored quota baseline'; el('create').click();
  await wait(() => el('project-state').textContent.includes('indexeddb'));
  const id = el('project-id').value;
  const { NativeIndexedDbProjectBackend } = await import('/crystal-developer/packages/projects/src/native-indexeddb.js');
  const { createOwnedProjectStore } = await import('/crystal-developer/packages/projects/src/owned-project-contracts.js');
  const { WorkbenchProjectSession } = await import('/crystal-developer/apps/headless/src/project-session.js');
  const { sha256Text } = await import('/crystal-developer/packages/chains/src/sha256.js');
  const native = new NativeIndexedDbProjectBackend(), failures = [];
  // Forward unchanged to the real backend and observe its actual rejection.
  const backend = { durability: 'indexeddb', get: id => native.get(id), compareAndSwap: async (...args) => {
    try { return await native.compareAndSwap(...args); }
    catch (error) { failures.push({ name: String(error?.name ?? ''), message: String(error?.message ?? '').slice(0,100) }); throw error; }
  } };
  const store = createOwnedProjectStore(backend, { hash: sha256Text, timestamp: () => new Date().toISOString() });
  const state = await store.open(id);
  const session = await WorkbenchProjectSession.open(store, id, state.project.title, state.project.revisions.at(-1).document);
  const original = await native.get(id);
  check(state.project.revision === 1 && state.durability === 'indexeddb' &&
    state.project.runs.length === 0 && state.project.revisions.every(r => r.document.source.source === ''), 'BASELINE');
  globalThis.__quotaFixture = { native, store, session, failures, id, original, hash, createOwnedProjectStore, sha256Text };
  return { id, baselineSHA256: await hash(original), revision: 1 };
}
async function exhaust() {
  const f = globalThis.__quotaFixture;
  const check = (v, code) => { if (!v) throw Error(code); };
  const bytes = new Uint8Array(256 * 1024);
  for (let i=0; i<bytes.length; i+=4096) crypto.getRandomValues(bytes.subarray(i,i+4096));
  const payload = Array.from(bytes, b => b.toString(16).padStart(2,'0')).join('');
  const saved = await f.session.appendAuthoredRecords(1, [{ kind: 'authored-quota-fixture', payload }]);
  check(saved.accepted === 'unsaved-memory' && saved.state.project.revision === 2 && saved.state.unsaved, 'FALLBACK_STATE_' + JSON.stringify({ accepted: saved.accepted, revision: saved.state.project.revision, unsaved: saved.state.unsaved, nativeFailures: f.failures }));
  check(f.failures.length === 1, 'NATIVE_FAILURE_COUNT');
  const durable = await f.native.get(f.id);
  check(durable === f.original, 'BASELINE_PRESERVED');
  const next = await f.session.appendAuthoredRecords(2, [{ kind: 'authored-recovery-note', value: 'still usable' }]);
  check(next.accepted === 'unsaved-memory' && next.state.project.revision === 3, 'MEMORY_USABLE');
  f.portable = await f.session.export();
  check(JSON.parse(f.portable).revision === 3 && f.failures.length === 1, 'PORTABLE');
  return { failure: f.failures[0], baselineSHA256: await f.hash(durable), portableSHA256: await f.hash(f.portable),
    fallbackRevision: 3, accepted: saved.accepted, payloadBytes: payload.length };
}
async function recover() {
  const f = globalThis.__quotaFixture;
  const check = (v, code) => { if (!v) throw Error(code); };
  const store = f.createOwnedProjectStore(f.native, { hash: f.sha256Text, timestamp: () => new Date().toISOString() });
  const imported = await store.import(f.portable, 'project:authored-quota-recovered');
  check(imported.durability === 'indexeddb' && !imported.unsaved && imported.project.revision === 3, 'RECOVERY');
  const state = await store.open(f.id);
  check(state.project.revision === 1 && await f.native.get(f.id) === f.original, 'ORIGINAL');
  const { WorkbenchProjectSession } = await import('/crystal-developer/apps/headless/src/project-session.js');
  const session = await WorkbenchProjectSession.open(store, imported.project.id, imported.project.title, imported.project.revisions.at(-1).document);
  const next = await session.appendAuthoredRecords(3, [{ kind: 'authored-post-quota', value: 'native write' }]);
  check(next.accepted === 'durable' && next.state.project.revision === 4, 'SUBSEQUENT_NATIVE');
  const reopened = await store.open(imported.project.id);
  check(reopened.project.revision === 4, 'REOPEN');
  const recoveredSHA256 = await f.hash(await store.export(imported.project.id));
  await f.native.close();
  return { originalRevision: state.project.revision, recoveredRevision: reopened.project.revision, recoveredSHA256, durable: true };
}
const tempPrefix = 'project-quota-browser-';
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
  check(buildIdentity.sha256 === '9f8cf9739a7018e3b295c90b675e31b6af30164595e184ccec9516dceb76925d', 'BUILD_IDENTITY');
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
  await command('Page.navigate', { url });
  for (let i=0; i<100; i++) {
    try { const state = await command('Runtime.evaluate', { expression: 'location.href', returnByValue: true });
      if (state.result.value === url) break; } catch {}
    await sleep(100);
  }
  async function evaluate(fn, value) {
    const response = await command('Runtime.evaluate', { expression: '(' + fn.toString() + ')(' +
      (value === undefined ? '' : JSON.stringify(value)) + ')', awaitPromise: true, returnByValue: true });
    return response.result.value;
  }
  const first = await evaluate(baseline);
  const origin = new URL(url).origin;
  const before = await command('Storage.getUsageAndQuota', { origin });
  check(Number.isFinite(before.usage) && before.usage >= 0, 'QUOTA_USAGE');
  let imposed;
  try {
    await command('Storage.overrideQuotaForOrigin', { origin, quotaSize: Math.ceil(before.usage) + 32768 });
    imposed = await command('Storage.getUsageAndQuota', { origin });
    check(imposed.overrideActive === true, 'QUOTA_OVERRIDE_UNAVAILABLE');
  } catch { throw Error('QUOTA_OVERRIDE_UNAVAILABLE'); }
  let failureResult;
  try { failureResult = await evaluate(exhaust); }
  finally { await command('Storage.overrideQuotaForOrigin', { origin }); }
  check(failureResult.failure.name === 'QuotaExceededError', 'NATIVE_QUOTA_ERROR_NOT_OBSERVED');
  check(failureResult.baselineSHA256 === first.baselineSHA256, 'BASELINE_HASH');
  const recovered = await evaluate(recover);
  check(recovered.durable && recovered.originalRevision === 1 && recovered.recoveredRevision === 4, 'RECOVERY');
  report = { sourceCommit: expected, probe, runId: process.env.GITHUB_RUN_ID, node: process.versions.node,
    image: process.env.ImageVersion, chrome: '158.0.8127.88', profileSHA256: sha(readFileSync(profilePath)),
    buildFiles: built.files, buildManifestSHA256: built.manifestSHA256, buildIdentity,
    quota: { imposed: true, usageBefore: before.usage, quotaBytes: imposed.quota, overrideActive: imposed.overrideActive },
    baseline: first, failure: failureResult, recovery: recovered, dataOnly: true };

} catch (error) {
  failure = error;
  console.error('PROJECT_QUOTA_PRIMARY=' + String(error?.stack ?? error).slice(0, 2000));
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
  console.log('PROJECT_QUOTA_CLEANUP=' + JSON.stringify(cleanup));
}
if (failure) throw failure;
check(cleanup.browserExitObserved && cleanup.browserGroup !== 'failed' && cleanup.serverExitObserved && cleanup.tempRemoved, 'CLEANUP');
console.log('PROJECT_QUOTA_RESULT=' + JSON.stringify({ ...report, cleanup }));
