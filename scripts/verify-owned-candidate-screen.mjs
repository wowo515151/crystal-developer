// Hosted only. Owned workbench and isolated native candidate service parity.
import { createHash } from 'node:crypto';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';
import { ownedWorkbenchPort } from './serve-owned-workbench.mjs';

const check = (value, code) => { if (!value) throw Error(code); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
async function checkReject(call, code) {
  try { await call(); } catch (error) { check(error?.code === code, 'REJECTION_CODE'); return; }
  throw Error('EXPECTED_REJECTION');
}
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
  /^[0-9a-f]{40}$/.test(expected) && process.env.GITHUB_SHA === expected &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(probe) &&
  process.env.GITHUB_RUN_ATTEMPT === '1' && process.versions.node === '24.22.3' &&
  process.env.ImageVersion === '20261129.29.1', 'HOST_IDENTITY');
const profilePath = 'solver-pipeline/hosted-candidate-screen/profile.json';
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
  const results = [];
  for (let index = 0; index < 2; index++) {
    p('selection').selectedIndex = index; p('selection').dispatchEvent(new Event('change'));
    p('run').value = 'run:qualification'; p('seed').value = 'seed:qualification';
    p('screen').click(); await wait(() => p('cancel').disabled);
    const status = p('status').textContent;
    const safeCode = /^Proposal unavailable: ([A-Z_]{1,48})$/.exec(status)?.[1];
    check(status.startsWith('Scoped screening abstained: 1 hypothetical candidates.'), safeCode ? 'SCREEN_UI_' + safeCode : 'SCREEN_STATUS');
    const screened = JSON.parse(p('result').textContent);
    check(screened.screening.decisions.length === 1 && screened.screening.decisions[0].evaluationDisposition === 'abstained', 'SCREEN_RESULT');
    results.push(screened);
  }
  return results;
}

const tempPrefix = 'owned-candidate-screen-';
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
  const built = buildOwnedWorkbench(join(temp, 'build'));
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

  const output = join(temp, 'native');
  const build = spawnSync(process.execPath, ['scripts/build-candidate-native.mjs', output], {
    encoding: 'utf8', timeout: 60000, maxBuffer: 1048576, env: { PATH: process.env.PATH ?? '' }
  });
  check(build.status === 0 && !build.error, 'NATIVE_BUILD');
  const binding = JSON.parse(build.stdout);
  check(binding.baseManifestSHA256 === built.manifestSHA256 &&
    binding.profileSHA256 === sha(readFileSync('scripts/candidate-native-build-profile.json')), 'NATIVE_BINDING');
  for (const [path, hash] of Object.entries(binding.emitted))
    check(sha(readFileSync(join(output, path))) === hash, 'EMITTED_PIN');
  const sdk = await import(pathToFileURL(join(output, 'packages/sdk/src/candidate-proposals.js')).href);
  const { CandidateScreenAuthority } = await import(pathToFileURL(join(output, 'packages/candidates/src/screen.js')).href);
  const { ownedCatalogueContracts } = await import(pathToFileURL(join(output, 'packages/projects/src/owned-project-contracts.js')).href);
  const services = { contracts: ownedCatalogueContracts, hash: async value => sha(value), yieldControl: async () => {} };
  let missingBackend = false;
  try { new CandidateScreenAuthority([], services); } catch (error) { missingBackend = error.code === 'VALIDATION_FAILED'; }
  check(missingBackend, 'EXPLICIT_BACKEND');
  const emptyAuthority = new CandidateScreenAuthority([], { ...services, Fraction: undefined });
  const commandPath = join(output, 'apps/headless/commands/candidate-proposals.mjs');
  function invoke(mode, input, ok = true) {
    const run = spawnSync(process.execPath, [commandPath, mode], { input: JSON.stringify(input), encoding: 'utf8',
      timeout: 60000, maxBuffer: 1100000, env: { PATH: process.env.PATH ?? '' } });
    if (!ok) { check(run.status !== 0 && !run.stdout && /CANDIDATE_COMMAND_REJECTED/.test(run.stderr), 'CLI_REJECTION'); return; }
    check(run.status === 0 && !run.error && !run.stderr, 'COMMAND_FAILED');
    const response = JSON.parse(run.stdout);
    check(response.mode === mode && response.fetchPolicy === 'deny-all-fetch' && response.fetchAttempts === 0, 'COMMAND_BINDING');
    return response.result;
  }
  const selections = [
    { parentId: 'JVASP-8555', policyId: 'policy:JVASP-8555-Na-K', maxSiteVisits: 4 },
    { parentId: 'JVASP-5', policyId: 'policy:JVASP-5-Ti-Zr', maxSiteVisits: 12 }
  ];
  // Establish the emitted native service outcome before exercising the browser.
  // Only bounded, enumerated failure codes enter the hosted log.
  for (const selection of selections) {
    const request = { parentId: selection.parentId, policyId: selection.policyId,
      runId: 'run:qualification', seed: 'seed:qualification',
      budget: { maxCandidates: 2, maxTuples: 2, maxSiteVisits: selection.maxSiteVisits } };
    try {
      const value = await sdk.runDeclaredCandidateScreen(request);
      check(value.screening.decisions.length === 1, 'SDK_SCREEN_COUNT');
    } catch (error) {
      const code = typeof error?.code === 'string' && /^[A-Z_]{1,48}$/.test(error.code) ? error.code : 'UNCLASSIFIED';
      throw Error('SDK_SCREEN_' + code);
    }
  }
  const first = await evaluate(exercise);
  const results = [];
  for (const [index, selection] of selections.entries()) {
    const request = { parentId: selection.parentId, policyId: selection.policyId,
      runId: 'run:qualification', seed: 'seed:qualification',
      budget: { maxCandidates: 2, maxTuples: 2, maxSiteVisits: selection.maxSiteVisits } };
    const envelope = { protocolVersion: 1, requestId: 'request:qualification', method: 'candidates.screen', arguments: [request] };
    const direct = await sdk.runDeclaredCandidateScreen(request);
    const cli = invoke('screen', request), agent = invoke('agent', envelope);
    check(agent.ok && agent.method === envelope.method && isDeepStrictEqual(first[index], direct) &&
      isDeepStrictEqual(cli, direct) && isDeepStrictEqual(agent.value, direct), 'SURFACE_PARITY');
    const generated = await sdk.runDeclaredCandidateProposal(request);
    check(isDeepStrictEqual(generated.batch, direct.screening.batch), 'GENERATION_PRESERVATION');
    const screen = direct.screening, candidate = screen.batch.candidates[0], decision = screen.decisions[0];
    await checkReject(() => emptyAuthority.screen({}, JSON.parse(JSON.stringify(screen.batch)), {}), 'PROTOTYPE_NOT_ADMITTED');
    check(direct.scientificQualification === false && screen.referenceKind === 'reviewed-reference-snapshot' &&
      screen.reference.entries.length === 2 && screen.oxidationPolicy?.id === 'policy:formal-binary-kcl-zro2-v1' &&
      screen.oxidationSHA256 === '7cda96cbb2d2bed457be1d6ef38114186b59b95a4a5a15d18d5618797dd4f6e0' &&
      decision.charge.status === 'balanced' && decision.charge.netOrderedCellCharge === 0 &&
      decision.charge.heuristicOnly === true && decision.charge.policyKind === 'native-reviewed-oxidation-states' &&
      decision.referenceComparison.status === 'not-found-in-searched-reference-scope' &&
      decision.referenceComparison.completeEquivalence === 'unknown' && decision.modelApplicability.status === 'not-evaluated' &&
      decision.evaluationDisposition === 'abstained' && decision.inheritedProperties.length === 0 &&
      candidate.geometryStatus === 'hypothetical_unrelaxed' && candidate.inheritedProperties.length === 0 &&
      isDeepStrictEqual(candidate.structure.lattice, screen.batch.parentPrototype.structure.lattice) &&
      isDeepStrictEqual(candidate.structure.sites.map(s => s.fractional), screen.batch.parentPrototype.structure.sites.map(s => s.fractional)), 'SCOPE_AND_LINEAGE');
    const pinned = new CandidateScreenAuthority([{ referenceSHA256: screen.referenceSHA256,
      referenceKind: 'reviewed-reference-snapshot', oxidationSHA256: screen.oxidationSHA256,
      oxidationKind: 'native-reviewed-oxidation-states' }], { ...services, Fraction: undefined });
    await pinned.admitReference(screen.reference, screen.oxidationPolicy);
    const altered = JSON.parse(JSON.stringify(screen.oxidationPolicy)); altered.states[0].oxidation = -2;
    await checkReject(() => pinned.admitReference(screen.reference, altered), 'REFERENCE_NOT_ADMITTED');
    await checkReject(() => emptyAuthority.admitReference(screen.reference, screen.oxidationPolicy), 'REFERENCE_NOT_ADMITTED');
    await checkReject(() => sdk.runDeclaredCandidateScreen({ ...request, oxidationPolicy: altered }), 'VALIDATION_FAILED');
    const limited = await sdk.runDeclaredCandidateScreen({ ...request, budget: { ...request.budget, maxSiteVisits: 1 } });
    check(limited.screening.decisions.length === 0 && limited.screening.batch.accounting.stop === 'site-budget', 'BUDGET');
    await checkReject(() => sdk.runDeclaredCandidateScreen({ ...request, prototype: 'caller-supplied' }), 'SERIALIZATION_INVALID');
    await checkReject(() => sdk.runDeclaredCandidateScreen({ ...request, policyId: selections[1-index].policyId }), 'VALIDATION_FAILED');
    await checkReject(() => sdk.runDeclaredCandidateScreen({ ...request, budget: { ...request.budget, maxCandidates: 999 } }), 'VALIDATION_FAILED');
    const controller = new AbortController(); controller.abort();
    await checkReject(() => sdk.runDeclaredCandidateScreen(request, controller.signal), 'CANCELLED');
    const rejected = invoke('agent', { ...envelope, arguments: [{ ...request, batch: { schema: 1 } }] });
    check(!rejected.ok && rejected.error.code === 'VALIDATION_FAILED', 'SERIALIZED_BATCH_REJECTED');
    invoke('screen', { ...request, policyId: 'unknown' }, false);
    results.push({ parentId: selection.parentId, resultSHA256: sha(JSON.stringify(direct)), decisions: screen.decisions.length,
      referenceSHA256: screen.referenceSHA256, oxidationSHA256: screen.oxidationSHA256,
      geometry: decision.geometry, charge: decision.charge.status, heuristicOnly: decision.charge.heuristicOnly,
      reference: decision.referenceComparison.status, model: decision.modelApplicability.status });
  }
  report = { sourceCommit: expected, probe, runId: process.env.GITHUB_RUN_ID, node: process.versions.node,
    image: process.env.ImageVersion, chrome: '158.0.8127.88', profileSHA256: sha(readFileSync(profilePath)),
    buildFiles: built.files, buildManifestSHA256: built.manifestSHA256, buildIdentity, binding,
    results, cliProcess: true, serializedAgentProcess: true, directSDK: true, uiParity: true, negatives: true,
    scientificQualification: false };
} catch (error) {
  failure = error;
  console.error('OWNED_CANDIDATE_SCREEN_PRIMARY=' + String(error?.message ?? 'unknown').slice(0, 300));
  console.error('OWNED_CANDIDATE_SCREEN_BROWSER_DIAGNOSTICS=' + JSON.stringify(browserDiagnostics));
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
  console.log('OWNED_CANDIDATE_SCREEN_CLEANUP=' + JSON.stringify(cleanup));
}
if (failure) throw failure;
check(cleanup.browserExitObserved && cleanup.browserGroup !== 'failed' && cleanup.serverExitObserved && cleanup.tempRemoved, 'CLEANUP');
console.log('OWNED_CANDIDATE_SCREEN_RESULT=' + JSON.stringify({ ...report, cleanup }));
