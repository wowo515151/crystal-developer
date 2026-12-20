// Hosted only. Owned workbench and isolated native candidate service parity.
import { createHash } from 'node:crypto';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { dirname, join, resolve } from 'node:path';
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
const profilePath = 'solver-pipeline/hosted-candidate-coexistence/profile.json';
const profile = JSON.parse(readFileSync(profilePath, 'utf8'));
const pins = new Map();
for (const item of [...profile.files, ...profile.assets]) {
  check(!pins.has(item.path) && sha(readFileSync(item.path)) === item.sha256, 'SOURCE_PIN_' + item.path);
  pins.set(item.path, item.sha256);
}
const chrome = '/opt/google/chrome/google-chrome';
check(execFileSync(chrome, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim() ===
  'Google Chrome 158.0.8127.88', 'CHROME_IDENTITY');

async function exercise() {
  const check = (value, code) => { if (!value) throw Error(code); };
  const el = selector => { const item = document.querySelector(selector); check(item, 'MISSING'); return item; };
  const wait = async predicate => {
    const until = performance.now() + 15000;
    while (!predicate()) { check(performance.now() < until, 'UI_TIMEOUT'); await new Promise(r => setTimeout(r, 25)); }
  };
  const p = name => el('#candidate-proposals-panel [data-' + name + ']');
  await wait(() => document.querySelector('#candidate-proposals-panel [data-load]'));
  p('load').click(); await wait(() => p('selection').options.length === 2 && !p('load').disabled);
  const results = {};
  for (const id of ['JVASP-8555', 'JVASP-5']) {
    const option = [...p('selection').options].find(option => option.dataset.parentId === id);
    check(option, 'SOURCE');
    p('selection').value = option.value; p('selection').dispatchEvent(new Event('change', { bubbles: true }));
    p('run').value = 'run:qualification'; p('seed').value = 'seed:qualification';
    p('start').click(); await wait(() => p('cancel').disabled);
    check(p('status').textContent.startsWith('Hypothetical unrelaxed proposals: 1.'), 'RESULT');
    results[id] = JSON.parse(p('result').textContent);
    check(results[id].batch.accounting.unchangedSource === 1 && results[id].batch.candidates[0].inheritedProperties.length === 0, 'LINEAGE');
  }
  // Exercise the same component's routing with authored UI-only choices. These
  // sentinels never enter the native registry or invoke a scientific service.
  const { mountCandidateProposals } = await import('/crystal-developer/apps/web/candidate-proposals/view.mjs');
  const container = document.createElement('div'); document.body.append(container);
  try {
    const calls = [], limits = { maxCandidates: 1, maxTuples: 1, maxSiteVisits: 1 };
    const choices = ['stub-policy-a', 'stub-policy-b'].map(policyId => ({ parentId: 'stub-parent', policyId, label: policyId, limits }));
    mountCandidateProposals(container, { choices: async () => choices, run: async request => {
      calls.push(request); return { batch: { candidates: [] } };
    } });
    const q = name => { const item = container.querySelector('[data-' + name + ']'); check(item, 'STUB_MISSING'); return item; };
    q('load').click(); await wait(() => q('selection').options.length === 2 && !q('load').disabled);
    for (const policyId of ['stub-policy-b', 'stub-policy-a']) {
      const option = [...q('selection').options].find(item => item.dataset.parentId === 'stub-parent' && item.dataset.policyId === policyId);
      check(option, 'STUB_OPTION'); q('selection').value = option.value;
      q('selection').dispatchEvent(new Event('change', { bubbles: true }));
      q('start').click(); await wait(() => q('cancel').disabled);
      const request = calls.at(-1);
      check(request?.parentId === 'stub-parent' && request.policyId === policyId, 'STUB_ROUTING');
    }
    check(calls.length === 2, 'STUB_COUNT');
  } finally { container.remove(); }
  return results;
}

const tempPrefix = 'owned-candidate-coexistence-';
const temp = mkdtempSync(join(process.env.RUNNER_TEMP, tempPrefix));
const cleanup = { browserExitObserved: false, serverExitObserved: false, tempRemoved: false };
let browser, server, socket, report, failure;
const browserDiagnostics = [];
const waitExit = child => new Promise(resolve => {
  if (!child || child.exitCode !== null || child.signalCode !== null) { resolve(true); return; }
  const timer = setTimeout(() => resolve(false), 3000);
  child.once('exit', () => { clearTimeout(timer); resolve(true); });
});
try {
  const output = join(temp, 'build');
  const build = spawnSync(process.execPath, ['scripts/build-candidate-native.mjs', output], {
    encoding: 'utf8', timeout: 60000, maxBuffer: 1048576, env: { PATH: process.env.PATH ?? '' } });
  check(build.status === 0 && !build.error, 'NATIVE_BUILD');
  const binding = JSON.parse(build.stdout);
  check(JSON.stringify(binding) === JSON.stringify(JSON.parse(readFileSync(join(output, 'candidate-native-build.json'), 'utf8'))), 'BUILD_BINDING');
  const buildManifest = readFileSync(join(output, 'workbench-build.json'));
  check(sha(buildManifest) === binding.baseManifestSHA256, 'BASE_PIN');
  const built = { output, manifestSHA256: sha(buildManifest), files: JSON.parse(buildManifest).files.length + 1 };
  for (const [path, hash] of Object.entries(binding.emitted)) check(sha(readFileSync(join(output, path))) === hash, 'EMITTED_PIN');
  const sourceManifest = JSON.parse(readFileSync('scripts/owned-workbench-manifest.json', 'utf8'));
  check(built.files === sourceManifest.modules.length + sourceManifest.assets.length +
    sourceManifest.notices.length + 5, 'BUILD_COUNT');
  const manifestBytes = readFileSync(join(built.output, 'workbench-build.json'));
  check(sha(manifestBytes) === built.manifestSHA256, 'BUILD_MANIFEST');
  const manifest = JSON.parse(manifestBytes), identity = manifest.identityInputs;
  check(identity.format === 'owned-workbench-build@1' && identity.nodeVersion === process.version &&
    identity.builderSHA256 === sha(readFileSync('scripts/build-owned-workbench.mjs')) &&
    manifest.files.length === built.files - 1 && identity.files.length === built.files - 2, 'BUILD_IDENTITY_INPUTS');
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
  check(ready.url === url && ready.files === built.files - 1 && ready.manifestSHA256 === built.manifestSHA256, 'SERVER_IDENTITY');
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
  socket.addEventListener('message', event => {
    const packet = JSON.parse(String(event.data));
    if (browserDiagnostics.length >= 20) return;
    const localPath = value => {
      try {
        const parsed = new URL(value);
        return parsed.origin === new URL(url).origin && /^[A-Za-z0-9_./-]{1,240}$/.test(parsed.pathname)
          ? parsed.pathname : 'non-local';
      } catch { return 'unknown'; }
    };
    if (packet.method === 'Network.responseReceived' && packet.params.response.status >= 400)
      browserDiagnostics.push({ kind: 'http-error', status: packet.params.response.status, path: localPath(packet.params.response.url) });
    if (packet.method === 'Runtime.exceptionThrown')
      browserDiagnostics.push({ kind: 'page-exception', path: localPath(packet.params.exceptionDetails.url) });
    if (packet.method === 'Log.entryAdded' && packet.params.entry.level === 'error')
      browserDiagnostics.push({ kind: 'browser-error', path: localPath(packet.params.entry.url) });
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
  await command('Runtime.enable');
  await command('Network.enable');
  await command('Log.enable');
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

  const first = await evaluate(exercise);
  const receipt = join(temp, 'native-evidence.json');
  const run = spawnSync(process.execPath, ['--experimental-strip-types','--test','--test-concurrency=1',
    '--test-reporter=tap','tests/candidate-parent-coexistence.test.mjs'], {
      encoding: 'utf8', timeout: 60000, maxBuffer: 1048576,
      env: { PATH: process.env.PATH ?? '', CRYSTAL_CANDIDATE_EVIDENCE: receipt }
    });
  if (run.status !== 0) {
    const code = (run.stdout ?? '').match(/\b(ERR_[A-Z_]+|ENOENT|EACCES|AssertionError)\b/)?.[0] ?? 'UNCLASSIFIED';
    const phase = (run.stdout ?? '').match(/CANDIDATE_TEST_PHASE [A-Z_]+/)?.[0] ?? 'NO_PHASE';
    throw Error('NATIVE_TEST_FAILED_' + code + '_' + phase);
  }
  const counts = Object.fromEntries(['tests','pass','fail','cancelled','skipped','todo'].map(key =>
    [key, Number((run.stdout ?? '').match(new RegExp('^# ' + key + ' ([0-9]+)\\s*$','m'))?.[1] ?? -1)]));
  check(counts.tests === 1 && counts.pass === 1 && ['fail','cancelled','skipped','todo'].every(k => counts[k] === 0), 'NATIVE_COUNTS');
  const native = JSON.parse(readFileSync(receipt, 'utf8'));
  check(isDeepStrictEqual(first, native), 'NATIVE_UI_PARITY');
  const commandPath = join(output, 'apps/headless/commands/candidate-proposals.mjs');
  function invoke(mode, input) {
    const child = spawnSync(process.execPath, [commandPath, mode], { input: JSON.stringify(input), encoding: 'utf8',
      timeout: 60000, maxBuffer: 1100000, env: { PATH: process.env.PATH ?? '' } });
    check(child.status === 0 && !child.error && !child.stderr, 'COMMAND_FAILED');
    const value = JSON.parse(child.stdout);
    check(value.mode === mode && value.trust === 'native-produced' && value.fetchPolicy === 'deny-all-fetch' && value.fetchAttempts === 0, 'COMMAND_BINDING');
    return value.result;
  }
  for (const [id, policyId, visits] of [['JVASP-8555','policy:JVASP-8555-Na-K',4], ['JVASP-5','policy:JVASP-5-Ti-Zr',12]]) {
    const request = { parentId: id, policyId, runId: 'run:qualification', seed: 'seed:qualification',
      budget: { maxCandidates: 2, maxTuples: 2, maxSiteVisits: visits } };
    const direct = invoke('generate', request);
    const agent = invoke('agent', { protocolVersion: 1, requestId: 'request:qualification', method: 'candidates.generate', arguments: [request] });
    check(isDeepStrictEqual(direct, native[id]) && agent.ok && isDeepStrictEqual(agent.value, direct), 'COMMAND_PARITY');
  }
  report = { sourceCommit: expected, probe, runId: process.env.GITHUB_RUN_ID, node: process.versions.node,
    image: process.env.ImageVersion, chrome: '158.0.8127.88', profileSHA256: sha(readFileSync(profilePath)),
    buildFiles: built.files, buildManifestSHA256: built.manifestSHA256, buildIdentity,
    resultSHA256: sha(JSON.stringify(native)), parents: Object.keys(native),
    retainedPerParent: 1, unchangedPerParent: 1, cliAgentParity: true, authoredPairRouting: true,
    scientificQualification: false, counts };

} catch (error) {
  failure = error;
  console.error('OWNED_CANDIDATE_PROPOSALS_PRIMARY=' + String(error?.message ?? 'unknown').slice(0, 300));
  console.error('OWNED_CANDIDATE_PROPOSALS_BROWSER_DIAGNOSTICS=' + JSON.stringify(browserDiagnostics));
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
  console.log('OWNED_CANDIDATE_PROPOSALS_CLEANUP=' + JSON.stringify(cleanup));
}
if (failure) throw failure;
check(cleanup.browserExitObserved && cleanup.browserGroup !== 'failed' && cleanup.serverExitObserved && cleanup.tempRemoved, 'CLEANUP');
console.log('OWNED_CANDIDATE_PROPOSALS_RESULT=' + JSON.stringify({ ...report, cleanup }));
