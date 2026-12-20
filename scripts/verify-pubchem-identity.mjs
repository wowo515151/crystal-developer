// Hosted only. Synthetic transport, real owned UI and emitted native inspection.
import { createHash } from 'node:crypto';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';
import { ownedWorkbenchPort } from './serve-owned-workbench.mjs';
import { makeFixtureFetch } from './pubchem-identity-fixtures.mjs';

const check = (value, code) => { if (!value) throw Error(code); };
const sha = value => createHash('sha256').update(value).digest('hex');
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
  /^[0-9a-f]{40}$/.test(expected) && process.env.GITHUB_SHA === expected &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(probe) &&
  process.env.GITHUB_RUN_ATTEMPT === '1' && process.versions.node === '24.22.3' &&
  process.env.ImageVersion === '20261129.29.1', 'HOST_IDENTITY');
const profilePath = 'solver-pipeline/hosted-pubchem-identity/profile.json';
const profile = JSON.parse(readFileSync(profilePath, 'utf8'));
const seen = new Set();
for (const item of [...profile.files, ...profile.assets]) {
  check(!seen.has(item.path) && sha(readFileSync(item.path)) === item.sha256, 'SOURCE_PIN_' + item.path);
  seen.add(item.path);
}
const chrome = '/opt/google/chrome/google-chrome';
check(execFileSync(chrome, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim() ===
  'Google Chrome 158.0.8127.88', 'CHROME_IDENTITY');
const prefix = 'pubchem-identity-';
const temp = mkdtempSync(join(process.env.RUNNER_TEMP, prefix));
const cleanup = { browserExitObserved: false, serverExitObserved: false, tempRemoved: false };
let browser, server, socket, failure, report;
const raw = {};
const waitExit = child => new Promise(resolve => {
  if (!child || child.exitCode !== null || child.signalCode !== null) { resolve(true); return; }
  const timer = setTimeout(() => resolve(false), 3000);
  child.once('exit', () => { clearTimeout(timer); resolve(true); });
});

async function exercise() {
  const check = (value, code) => { if (!value) throw Error(code); };
  const el = id => { const item = document.getElementById(id); check(item, 'MISSING_' + id); return item; };
  const wait = async (phase, predicate) => {
    const until = performance.now() + 15000;
    while (!predicate()) { check(performance.now() < until, 'UI_TIMEOUT_' + phase); await new Promise(r => setTimeout(r, 25)); }
  };
  await wait('APP', () => document.getElementById('create')?.disabled === false &&
    document.getElementById('workbench-chain-f-status')?.textContent.startsWith('Source studies loaded.'));
  el('title').value = 'Synthetic PubChem companion test'; el('create').click();
  await wait('CREATE', () => el('project-state').textContent.includes('revision 1'));
  const id = el('project-id').value;
  el('identity-cids').value = '900000001,900000002'; el('identity-capture').click();
  await wait('CAPTURE', () => !el('identity-save').disabled);
  const capture = JSON.parse(el('identity-raw').value);
  check(capture.records.length === 2 && capture.records[0].sdf.dimension === 3 &&
    capture.records[1].sdf.dimension === 2 && capture.records[1].sdfAttempts.length === 2 &&
    capture.records.every(row => row.properties.cidCheck === 'matched'), 'UI_CAPTURE');
  el('identity-save').click();
  await wait('SAVE', () => el('identity-status').textContent.startsWith('Retained inert companion'));
  check(el('project-state').textContent.includes('revision 2'), 'UI_SAVE');
  el('identity-cids').value = '900000003'; el('identity-cids').dispatchEvent(new Event('input'));
  check(el('identity-save').disabled && !el('identity-raw').value, 'UI_CLEAR');
  return { id, capture };
}

try {
  const built = buildOwnedWorkbench(join(temp, 'build'));
  const at = path => import(pathToFileURL(join(built.output, path)).href);
  const data = await at('packages/chains/src/pubchem-identity-data.js');
  const sdk = await at('packages/sdk/src/pubchem-identity.mjs');
  const agent = await at('packages/sdk/src/pubchem-identity-agent.mjs');
  const lookup = await at('apps/web/owned-workbench/pubchem-lookup.mjs');
  const fixture = makeFixtureFetch();
  const cids = ['900000001','900000002'];
  const capture = await data.acquirePubChemIdentityCapture(cids, { fetchImpl: fixture.fetchFixture });
  const inspected = await sdk.inspectPubChemIdentityCapture(capture);
  check(inspected.authority === 'none' && !inspected.executed && inspected.status === 'integrity-checked-untrusted', 'INSPECTION_SCOPE');
  check(capture.records[0].sdf.cidCheck === 'matched' && capture.records[1].sdf.dimension === 2 &&
    capture.records[1].sdfAttempts[0].outcome === 'not-found' &&
    capture.records[1].sdfAttempts[1].selected && fixture.requests.length === 5, 'FALLBACK');
  const legacy = await lookup.loadPubChemMolecule(cids[0], { fetchImpl: fixture.fetchFixture });
  check(legacy.data === capture.records[0].sdf.legacyCapture.sdf &&
    legacy.identityCheck === capture.records[0].sdf.legacyCapture.identityCheck, 'LEGACY');
  const mismatch = await data.acquirePubChemIdentityCapture([cids[0]], { fetchImpl: makeFixtureFetch('mismatch').fetchFixture });
  check(mismatch.records[0].sdf.cidCheck === 'mismatch' && mismatch.records[0].sdf.legacyCapture === null &&
    mismatch.records[0].properties.cidCheck === 'mismatch' && mismatch.records[0].properties.properties === null, 'MISMATCH');
  const missing = await data.acquirePubChemIdentityCapture([cids[0]], { fetchImpl: makeFixtureFetch('missing-fields').fetchFixture });
  check(missing.records[0].properties.properties.ConnectivitySMILES === null &&
    missing.records[0].properties.properties.SMILES === 'fixture-stereo', 'NO_SUBSTITUTION');
  const invalid = await data.acquirePubChemIdentityCapture([cids[0]], { fetchImpl: makeFixtureFetch('invalid-utf8').fetchFixture });
  check(invalid.records[0].properties.reason === 'invalid-response', 'UTF8');
  const cancelled = new AbortController(); cancelled.abort();
  const noFetch = makeFixtureFetch();
  const aborted = await data.acquirePubChemIdentityCapture(cids, { signal: cancelled.signal, fetchImpl: noFetch.fetchFixture });
  check(!noFetch.requests.length && aborted.records.every(row => row.sdf.reason === 'cancelled' &&
    row.properties.reason === 'cancelled'), 'CANCEL');
  const tampered = JSON.parse(JSON.stringify(capture)); tampered.records[0].properties.rawText += ' ';
  let rejected = false; try { await sdk.inspectPubChemIdentityCapture(tampered); } catch { rejected = true; }
  check(rejected, 'TAMPER');
  const agentCommand = { protocolVersion: 1, requestId: 'request:fixture', method: 'pubchem.identity.inspect', arguments: [capture] };
  const dispatched = JSON.parse(await agent.dispatchPubChemIdentityAgent(JSON.stringify(agentCommand)));
  check(dispatched.ok && isDeepStrictEqual(dispatched.value, inspected), 'AGENT_PARITY');
  const badAgent = JSON.parse(await agent.dispatchPubChemIdentityAgent(JSON.stringify({ ...agentCommand, arguments: [tampered] })));
  check(!badAgent.ok, 'AGENT_TAMPER');
  const cli = (mode, input) => spawnSync(process.execPath, [join(built.output, 'apps/headless/commands/pubchem-identity.mjs'), mode],
    { input: JSON.stringify(input), encoding: 'utf8', timeout: 20000, maxBuffer: 1100000, env: { PATH: process.env.PATH ?? '' } });
  const direct = cli('inspect', capture), viaAgent = cli('agent', agentCommand), bad = cli('inspect', tampered);
  check(direct.status === 0 && viaAgent.status === 0 && bad.status === 1 &&
    isDeepStrictEqual(JSON.parse(direct.stdout), inspected) && isDeepStrictEqual(JSON.parse(viaAgent.stdout), dispatched), 'CLI_PARITY');
  const limitedFetch = makeFixtureFetch('limited');
  const limited = await data.acquirePubChemIdentityCapture(cids, { fetchImpl: limitedFetch.fetchFixture });
  check(limitedFetch.requests.length === 1 && limited.records[0].sdf.reason === 'rate-limit' &&
    limited.records[1].sdf.reason === 'not-attempted', 'BACKOFF');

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
  check(ready.url === url && ready.manifestSHA256 === built.manifestSHA256, 'SERVER_IDENTITY');
  const userData = join(temp, 'chrome');
  browser = spawn(chrome, ['--headless','--no-first-run','--no-default-browser-check','--disable-background-networking',
    '--disable-component-update','--disable-sync','--disable-extensions','--disable-gpu',
    '--proxy-server=http://127.0.0.1:9','--proxy-bypass-list=127.0.0.1',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--remote-debugging-address=127.0.0.1',
    '--remote-debugging-port=0','--user-data-dir=' + userData,'about:blank'],
    { detached: true, stdio: ['ignore','ignore','pipe'] });
  browser.stderr.resume();
  let port;
  for (let i=0; i<100 && !port; i++) {
    check(browser.exitCode === null, 'CHROME_EXIT');
    try { port = Number(readFileSync(join(userData,'DevToolsActivePort'),'utf8').split('\n')[0]); } catch {}
    if (!port) await sleep(100);
  }
  check(Number.isInteger(port) && port > 0, 'CDP_START');
  const pages = await fetch('http://127.0.0.1:' + port + '/json/list').then(r => r.json());
  const page = pages.find(p => p.type === 'page' && p.url === 'about:blank');
  check(page?.webSocketDebuggerUrl?.startsWith('ws://127.0.0.1:' + port + '/'), 'CDP_PAGE');
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('CDP_OPEN')), 5000);
    socket.addEventListener('open', () => { clearTimeout(timer); resolve(); }, { once: true });
    socket.addEventListener('error', () => { clearTimeout(timer); reject(Error('CDP_SOCKET')); }, { once: true });
  });
  let id = 0;
  function command(method, params = {}) {
    const key = ++id;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { socket.removeEventListener('message', receive); reject(Error('CDP_TIMEOUT_' + method)); }, 45000);
      function receive(event) {
        const packet = JSON.parse(String(event.data)); if (packet.id !== key) return;
        clearTimeout(timer); socket.removeEventListener('message', receive);
        if (packet.error || packet.result?.exceptionDetails) reject(Error('CDP_ERROR_' + method + ' ' +
          String(packet.error?.message ?? packet.result.exceptionDetails.exception?.description ?? '').slice(0,300)));
        else resolve(packet.result);
      }
      socket.addEventListener('message', receive); socket.send(JSON.stringify({ id: key, method, params }));
    });
  }
  await command('Page.enable'); await command('Runtime.enable');
  // Only this authored fixture can answer provider calls in the browser.
  const injection = '(() => { const fixture = (' + makeFixtureFetch.toString() + ')(); const local = globalThis.fetch.bind(globalThis);' +
    'globalThis.fetch = (url, init) => { const target = new URL(url, location.href);' +
    'if (target.origin === "https://pubchem.ncbi.nlm.nih.gov") return fixture.fetchFixture(target.href, init);' +
    'if (target.origin === location.origin) return local(url, init); throw Error("FIXTURE_NETWORK_DENIED"); }; })()';
  await command('Page.addScriptToEvaluateOnNewDocument', { source: injection });
  await command('Page.navigate', { url });
  let navigated = false;
  for (let i = 0; i < 100 && !navigated; i++) {
    try {
      const state = await command('Runtime.evaluate', { expression: 'location.href', returnByValue: true });
      navigated = state.result.value === url;
    } catch { /* Navigation can replace the execution context. */ }
    if (!navigated) await sleep(100);
  }
  check(navigated, 'UI_NAVIGATION');
  const uiResult = await command('Runtime.evaluate', { expression: '(' + exercise.toString() + ')()',
    awaitPromise: true, returnByValue: true });
  check(uiResult.result?.value?.capture, 'UI_RESULT');
  const ui = uiResult.result.value;
  const uiInspection = await sdk.inspectPubChemIdentityCapture(ui.capture);
  check(uiInspection.authority === 'none', 'UI_INSPECTION');
  raw.native = JSON.stringify(inspected); raw.ui = JSON.stringify(ui);
  raw.agent = JSON.stringify(dispatched); raw.cli = direct.stdout;
  report = { sourceCommit: expected, probe, runId: process.env.GITHUB_RUN_ID, node: process.versions.node,
    image: process.env.ImageVersion, chrome: '158.0.8127.88', profileSHA256: sha(readFileSync(profilePath)),
    buildManifestSHA256: built.manifestSHA256, rawSHA256: Object.fromEntries(Object.entries(raw).map(([k,v]) => [k,sha(v)])),
    syntheticOnly: true, liveProviderRequests: 0, legacyPreserved: true, fallback: true, mismatch: true,
    cancellation: true, backoff: true, tamperRejected: true, uiSave: true, cliAgentInspectionParity: true,
    scientificAdmission: false };
} catch (error) {
  failure = error; console.error('PUBCHEM_IDENTITY_PRIMARY=' + String(error?.message ?? 'unknown').slice(0,300));
} finally {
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
  check(dirname(actual) === parent && actual.startsWith(resolve(parent, prefix)), 'TEMP_CONTAINMENT');
  rmSync(actual, { recursive: true, force: true }); cleanup.tempRemoved = true;
  console.log('PUBCHEM_IDENTITY_CLEANUP=' + JSON.stringify(cleanup));
}
if (failure) throw failure;
check(cleanup.browserExitObserved && cleanup.browserGroup !== 'failed' && cleanup.serverExitObserved && cleanup.tempRemoved, 'CLEANUP');
for (const [surface, text] of Object.entries(raw))
  console.log('PUBCHEM_IDENTITY_RAW=' + JSON.stringify({ surface, sha256: sha(text), text }));
console.log('PUBCHEM_IDENTITY_RESULT=' + JSON.stringify({ ...report, cleanup }));
