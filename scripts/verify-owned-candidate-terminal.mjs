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
const profilePath = 'solver-pipeline/hosted-candidate-terminal/profile.json';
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
  p('selection').selectedIndex = 0; p('selection').dispatchEvent(new Event('change'));
  p('run').value = 'run:qualification'; p('seed').value = 'seed:qualification';
  p('terminal').click(); await wait(() => p('cancel').disabled);
  const status = p('status').textContent;
  const code = /^Proposal unavailable: ([A-Z_]{1,48})$/.exec(status)?.[1];
  check(status.startsWith('Synthetic terminal demonstration: 1 incomplete hypotheses.'), code ? 'TERMINAL_UI_' + code : 'TERMINAL_UI_STATUS');
  check(p('terminal-summary').textContent.includes('yield unknown'), 'TERMINAL_UI_SUMMARY');
  return p('result').textContent;
}
const tempPrefix = 'owned-candidate-terminal-';
const temp = mkdtempSync(join(process.env.RUNNER_TEMP, tempPrefix));
const cleanup = { browserExitObserved: false, serverExitObserved: false, tempRemoved: false };
let browser, server, socket, report, failure, rawEvidence;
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
  const request = { selection: { parentId: 'JVASP-8555', policyId: 'policy:JVASP-8555-Na-K',
    runId: 'run:qualification', seed: 'seed:qualification', budget: { maxCandidates: 2, maxTuples: 2, maxSiteVisits: 4 } },
    templateId: 'demo:terminal-template', requiredForm: 'powder',
    budget: { maxAttempts: 8, maxHypotheses: 8, maxSiteVisits: 128, maxBalanceOperations: 20000, maxRouteCalls: 1, maxRouteTargets: 2 } };
  const direct = await sdk.runDeclaredCandidateTerminal(request);
  const disposition = direct.terminal.decisions[0]?.disposition;
  const knownDispositions = ['retained','outside-domain','balance-ambiguous','balance-sign-incompatible','balance-unsupported','balance-invalid','duplicate','cancelled'];
  check(direct.terminal.hypotheses.length === 1, 'TERMINAL_DECISION_' +
    (knownDispositions.includes(disposition) ? disposition.toUpperCase().replaceAll('-', '_') : 'UNKNOWN'));
  const h = direct.terminal.hypotheses[0], candidate = direct.terminal.batch.candidates[0];
  check(direct.scientificQualification === false && direct.terminal.templatePackKind === 'synthetic-fixture' &&
    direct.terminal.hypotheses.length === 1 && h.phaseBinding.conversionSpeciesId !== h.phaseBinding.finalSpeciesId &&
    h.conservation.chargeKnown && h.conservation.residuals.every(value => value === '0') &&
    h.processAssessment.checks.conditions.status === 'unknown' && h.unresolved.manufacturingYield === 'unknown' &&
    h.applicability.candidateValidation === 'not-evaluated' && h.classification === 'incomplete' &&
    h.precursorConnection.status === 'searched' && direct.terminal.catalogueScope.allowedProducerIds.length === 0 &&
    candidate.geometryStatus === 'hypothetical_unrelaxed' && candidate.inheritedProperties.length === 0,
    'TERMINAL_SCOPE');
  const intermediate = h.recipe.states.find(state => state.speciesId === h.phaseBinding.conversionSpeciesId);
  const final = h.recipe.states.find(state => state.speciesId === h.phaseBinding.finalSpeciesId);
  check(intermediate.identity.status === 'known' && intermediate.identity.value.phaseId === undefined &&
    final.identity.status === 'known' && final.identity.value.phaseId === candidate.phase.id &&
    isDeepStrictEqual(candidate.structure.lattice, direct.terminal.batch.parentPrototype.structure.lattice),
    'PHASE_AND_GEOMETRY');
  function semantic(value) {
    if (Array.isArray(value)) return value.map(semantic);
    if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value)
      .filter(([key]) => key !== 'elapsedMilliseconds' && key !== 'executionSHA256').map(([key, item]) => [key, semantic(item)]));
    return value;
  }
  const commandPath = join(output, 'apps/headless/commands/candidate-proposals.mjs');
  const rawCommandOutputs = [];
  function invoke(mode, input, ok = true) {
    const run = spawnSync(process.execPath, [commandPath, mode], { input: JSON.stringify(input), encoding: 'utf8',
      timeout: 60000, maxBuffer: 1100000, env: { PATH: process.env.PATH ?? '' } });
    if (!ok) { check(run.status !== 0 && !run.stdout && /CANDIDATE_COMMAND_REJECTED/.test(run.stderr), 'CLI_REJECTION'); return; }
    check(run.status === 0 && !run.error && !run.stderr, 'COMMAND_FAILED');
    rawCommandOutputs.push(run.stdout);
    const response = JSON.parse(run.stdout);
    check(response.mode === mode && response.fetchPolicy === 'deny-all-fetch' && response.fetchAttempts === 0, 'COMMAND_BINDING');
    return response.result;
  }
  const envelope = { protocolVersion: 1, requestId: 'request:qualification', method: 'candidates.terminal', arguments: [request] };
  const cli = invoke('terminal', request), agent = invoke('agent', envelope);
  check(agent.ok && agent.method === envelope.method && isDeepStrictEqual(semantic(cli), semantic(direct)) &&
    isDeepStrictEqual(semantic(agent.value), semantic(direct)), 'NATIVE_PARITY');
  const rawUI = await evaluate(exercise), ui = JSON.parse(rawUI);
  check(isDeepStrictEqual(semantic(ui), semantic(direct)), 'UI_PARITY');
  await checkReject(() => sdk.runDeclaredCandidateTerminal({ ...request, templateId: 'unreviewed' }), 'VALIDATION_FAILED');
  await checkReject(() => sdk.runDeclaredCandidateTerminal({ ...request, pack: {} }), 'VALIDATION_FAILED');
  await checkReject(() => sdk.runDeclaredCandidateTerminal({ ...request, selection: { ...request.selection, batch: {} } }), 'VALIDATION_FAILED');
  const controller = new AbortController(); controller.abort();
  await checkReject(() => sdk.runDeclaredCandidateTerminal(request, controller.signal), 'CANCELLED');
  const rejected = invoke('agent', { ...envelope, arguments: [{ ...request, authority: {} }] });
  check(!rejected.ok && rejected.error.code === 'VALIDATION_FAILED', 'AGENT_AUTHORITY_REJECTED');
  invoke('terminal', { ...request, templateId: 'unreviewed' }, false);
  const outside = await sdk.runDeclaredCandidateTerminal({ ...request, selection: {
    ...request.selection, parentId: 'JVASP-5', policyId: 'policy:JVASP-5-Ti-Zr',
    budget: { maxCandidates: 2, maxTuples: 2, maxSiteVisits: 12 } } });
  check(outside.terminal.hypotheses.length === 0 && outside.terminal.decisions[0].disposition === 'outside-domain', 'DOMAIN_ABSTENTION');
  const film = await sdk.runDeclaredCandidateTerminal({ ...request, requiredForm: 'film' });
  check(film.terminal.hypotheses[0].requiredOperationCheck.missing.includes('growth') &&
    film.terminal.hypotheses[0].processAssessment.checks.form.status === 'fail', 'FORM_REQUIREMENT');
  // Keep exact per-surface evidence. Semantic parity excludes only planner
  // elapsed time and the dependent execution digest, never scientific fields.
  rawEvidence = { sdk: JSON.stringify(direct), ui: rawUI,
    cli: rawCommandOutputs[0], agent: rawCommandOutputs[1] };
  const rawSHA256 = Object.fromEntries(Object.entries(rawEvidence).map(([surface, text]) => [surface, sha(text)]));
  report = { sourceCommit: expected, probe, runId: process.env.GITHUB_RUN_ID, node: process.versions.node,
    image: process.env.ImageVersion, chrome: '158.0.8127.88', profileSHA256: sha(readFileSync(profilePath)),
    buildFiles: built.files, buildManifestSHA256: built.manifestSHA256, buildIdentity, binding,
    rawSHA256, semanticSHA256: sha(JSON.stringify(semantic(direct))), templatePackSHA256: direct.terminal.templatePackSHA256,
    templateKind: direct.terminal.templatePackKind, residuals: h.conservation.residuals,
    phaseBinding: h.phaseBinding.method, conditions: h.processAssessment.checks.conditions.status,
    yield: h.unresolved.manufacturingYield, precursor: h.precursorConnection.status,
    cliProcess: true, serializedAgentProcess: true, directSDK: true, uiParity: true, negatives: true, scientificQualification: false };} catch (error) {
  failure = error;
  console.error('OWNED_CANDIDATE_TERMINAL_PRIMARY=' + String(error?.message ?? 'unknown').slice(0, 300));
  console.error('OWNED_CANDIDATE_TERMINAL_BROWSER_DIAGNOSTICS=' + JSON.stringify(browserDiagnostics));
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
  console.log('OWNED_CANDIDATE_TERMINAL_CLEANUP=' + JSON.stringify(cleanup));
}
if (failure) throw failure;
check(cleanup.browserExitObserved && cleanup.browserGroup !== 'failed' && cleanup.serverExitObserved && cleanup.tempRemoved, 'CLEANUP');
for (const [surface, text] of Object.entries(rawEvidence))
  console.log('OWNED_CANDIDATE_TERMINAL_RAW=' + JSON.stringify({ surface, sha256: sha(text), text }));
console.log('OWNED_CANDIDATE_TERMINAL_RESULT=' + JSON.stringify({ ...report, cleanup }));
