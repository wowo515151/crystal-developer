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
const profilePath = 'solver-pipeline/hosted-candidate-terminal-evidence/profile.json';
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
  const el = id => { const item = document.getElementById(id); check(item, 'MISSING_' + id); return item; };
  const p = name => { const item = document.querySelector('#candidate-proposals-panel [data-' + name + ']'); check(item, 'MISSING_' + name); return item; };
  const wait = async (phase, predicate) => {
    const until = performance.now() + 15000;
    while (!predicate()) { check(performance.now() < until, 'UI_TIMEOUT_' + phase); await new Promise(r => setTimeout(r, 25)); }
  };
  await wait('APP', () => document.querySelector('#candidate-proposals-panel [data-load]') &&
    document.getElementById('workbench-chain-f-status')?.textContent.startsWith('Source studies loaded.') && !el('create').disabled);
  el('title').value = 'Terminal evidence qualification'; el('create').click();
  await wait('CREATE', () => el('project-state').textContent.includes('revision 1'));
  const id = el('project-id').value;
  p('load').click(); await wait('LOAD', () => p('selection').options.length === 2 && !p('load').disabled);
  p('selection').selectedIndex = 0; p('selection').dispatchEvent(new Event('change'));
  p('run').value = 'run:qualification'; p('seed').value = 'seed:qualification';
  p('terminal').click(); await wait('RUN', () => p('cancel').disabled);
  check(p('status').textContent.startsWith('Synthetic terminal demonstration:'), 'UI_TERMINAL');
  p('save').click(); await wait('SAVE', () => p('status').textContent.startsWith('Saved to project '));
  check(el('project-state').textContent.includes('revision 2') && el('project-state').textContent.includes('indexeddb'), 'UI_CAS');
  p('inspect').click(); await wait('INSPECT', () => p('status').textContent.startsWith('Saved terminal evidence is'));
  const evidence = JSON.parse(p('result').textContent);
  check(evidence.authority === 'none' && evidence.entries.length === 1 &&
    evidence.entries[0].status === 'integrity-checked-untrusted', 'UI_INSPECTION');
  p('export').click(); await wait('PACKAGE', () => p('package').value.length > 0);
  check(p('status').textContent.startsWith('Selected whole project sealed'), 'UI_PACKAGE');
  return { id, evidence, packageText: p('package').value };
}
async function reopenUI(id) {
  const check = (value, code) => { if (!value) throw Error(code); };
  const el = id => { const item = document.getElementById(id); check(item, 'MISSING_' + id); return item; };
  const p = name => document.querySelector('#candidate-proposals-panel [data-' + name + ']');
  const wait = async (phase, predicate) => {
    const until = performance.now() + 15000;
    while (!predicate()) { check(performance.now() < until, 'REOPEN_TIMEOUT_' + phase); await new Promise(r => setTimeout(r, 25)); }
  };
  await wait('APP', () => document.querySelector('#candidate-proposals-panel [data-load]') &&
    document.getElementById('workbench-chain-f-status')?.textContent.startsWith('Source studies loaded.') && !el('open').disabled);
  check(el('project-state').textContent.startsWith('No project open.'), 'FRESH_REALM');
  el('project-id').value = id; el('open').click();
  await wait('OPEN', () => {
    const status = el('status').textContent;
    if (status && !['Working…','Completed.'].includes(status))
      throw Error('REOPEN_REJECTED_' + status.replace(/[^A-Za-z0-9]+/g, '_').slice(0, 120));
    return el('project-state').textContent.startsWith(id + ' · revision 2');
  });
  p('inspect').click(); await wait('INSPECT', () => p('status').textContent.startsWith('Saved terminal evidence is'));
  check(p('save').disabled, 'NO_LIVE_ISSUANCE_ON_REOPEN');
  return JSON.parse(p('result').textContent);
}
const tempPrefix = 'candidate-terminal-evidence-';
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
  const ui = await evaluate(exercise);
  const uiRecord = ui.evidence.entries[0].record;
  check(uiRecord.executionKind === 'native' && uiRecord.compiler === null &&
    uiRecord.result.scientificQualification === false && uiRecord.result.terminal.templatePackKind === 'synthetic-fixture',
    'UI_SCOPE');
  const priorRealm = await command('Runtime.evaluate', { expression: 'performance.timeOrigin', returnByValue: true });
  await command('Page.reload');
  let freshRealm = false;
  for (let i = 0; i < 150 && !freshRealm; i++) {
    try {
      const state = await command('Runtime.evaluate', { expression: 'performance.timeOrigin', returnByValue: true });
      freshRealm = state.result.value !== priorRealm.result.value;
    } catch { /* navigation may temporarily replace the context */ }
    if (!freshRealm) await sleep(100);
  }
  check(freshRealm, 'FRESH_REALM');
  const reopened = await evaluate(reopenUI, ui.id);
  check(isDeepStrictEqual(reopened, ui.evidence), 'UI_REOPEN');
  const moduleAt = path => import(pathToFileURL(join(output, path)).href);
  const host = await moduleAt('apps/headless/src/candidate-terminal-project.js');
  const projects = await moduleAt('packages/projects/src/owned-project-contracts.js');
  const storeModule = await moduleAt('packages/projects/src/store.js');
  const sessions = await moduleAt('apps/headless/src/project-session.js');
  const packages = await moduleAt('apps/headless/src/project-research-package.js');
  const { sha256Text } = await moduleAt('packages/chains/src/sha256.js');
  const nativeEntry = JSON.parse(ui.packageText).entries.find(entry => entry.id === 'entry:native-project');
  const initial = JSON.parse(nativeEntry.data).revisions.at(-1).document;
  const makeStore = () => projects.createOwnedProjectStore(new storeModule.MemoryProjectBackend(), {
    hash: sha256Text, timestamp: () => new Date().toISOString()
  });
  // The existing inert package-import compatibility profile requires a
  // nonempty R1 costScenarios object. Preserve the UI package separately.
  const inputs = { costScenarios: { fixture: {} } };
  const nativeInitial = { ...initial, authoredRecords: [], input: { ...initial.input, inputs,
    hash: await sha256Text(JSON.stringify(inputs)) } };
  const store = makeStore(), nativeProjectId = 'project:native-terminal-evidence';
  const session = await sessions.WorkbenchProjectSession.open(store, nativeProjectId, 'Native evidence fixture', nativeInitial);
  const live = await sdk.runDeclaredCandidateTerminal(request);
  const save = (result, revision, parent = null) => host.saveCandidateTerminalEvidence(session, result, nativeProjectId, revision, parent, () => true);
  await checkReject(() => save(JSON.parse(JSON.stringify(live)), 1), 'VALIDATION_FAILED');
  const saved = await save(live, 1);
  check(saved.projectId === nativeProjectId && saved.revision === 2 && saved.accepted === 'unsaved-memory' &&
    saved.readback === 'verified-untrusted', 'NATIVE_SAVE');
  await checkReject(() => save(live, 1), 'VALIDATION_FAILED');
  const records = session.document.authoredRecords;
  const inspected = await sdk.inspectCandidateTerminalEvidence(records);
  check(inspected.entries.length === 1 && inspected.entries[0].record.sha256 === saved.recordSHA256 &&
    inspected.authority === 'none' && inspected.executed === false, 'NATIVE_INSPECTION');
  const tampered = JSON.parse(JSON.stringify(records));
  tampered[0].result.terminal.hypotheses[0].unresolved.manufacturingYield = 'measured';
  check((await sdk.inspectCandidateTerminalEvidence(tampered)).entries[0].status === 'invalid', 'TAMPER');
  const packageText = await host.exportCandidateTerminalResearchPackage(session, nativeProjectId, 2, () => true);
  const packageInspection = await sdk.inspectCandidateTerminalResearchPackage(packageText);
  check(isDeepStrictEqual(packageInspection.evidence, inspected) && !packageInspection.imported && !packageInspection.executed,
    'PACKAGE_INSPECTION');
  const importedStore = makeStore(), doc = session.document;
  const restored = await packages.restoreProjectResearchPackageInert(importedStore, packageText, {
    newProjectId: 'project:terminal-import', packs: doc.packs, input: doc.input, signal: new AbortController().signal
  }, sha256Text, null);
  check(restored.importedInert && !restored.executed && !restored.replayPerformed, 'INERT_RESTORE');
  const imported = await sessions.WorkbenchProjectSession.open(importedStore, 'project:terminal-import', 'Imported', doc);
  const prior = await sdk.inspectCandidateTerminalEvidence(imported.document.authoredRecords);
  check(isDeepStrictEqual(prior, inspected), 'IMPORTED_HISTORY');
  check(imported.state.project.revision === 2, 'IMPORTED_REVISION_PRESERVED');
  await checkReject(() => host.saveCandidateTerminalEvidence(imported, JSON.parse(JSON.stringify(live)),
    'project:terminal-import', 2, saved.recordSHA256, () => true), 'VALIDATION_FAILED');
  const fresh = await sdk.runDeclaredCandidateTerminal(request);
  const next = await host.saveCandidateTerminalEvidence(imported, fresh, 'project:terminal-import', 2, saved.recordSHA256, () => true);
  const history = await sdk.inspectCandidateTerminalEvidence(imported.document.authoredRecords);
  check(next.revision === 3 && history.entries.length === 2 &&
    isDeepStrictEqual(history.entries[0], inspected.entries[0]) &&
    history.entries[1].record.parent.projectId === nativeProjectId && history.entries[1].record.parent.sha256 === saved.recordSHA256,
    'FRESH_PREPARATION_LINEAGE');
  const commandPath = join(output, 'apps/headless/commands/candidate-proposals.mjs');
  const rawCommands = {};
  function invoke(mode, input) {
    const run = spawnSync(process.execPath, [commandPath, mode], { input: JSON.stringify(input), encoding: 'utf8',
      timeout: 60000, maxBuffer: 1100000, env: { PATH: process.env.PATH ?? '' } });
    check(run.status === 0 && !run.error && !run.stderr, 'COMMAND_' + mode);
    rawCommands[mode + ':' + (input?.method ?? 'direct')] = run.stdout;
    const response = JSON.parse(run.stdout);
    check(response.fetchPolicy === 'deny-all-fetch' && response.fetchAttempts === 0, 'COMMAND_FETCH');
    return response.result;
  }
  const uiRecords = ui.evidence.entries.map(entry => entry.record);
  const uiPackage = await sdk.inspectCandidateTerminalResearchPackage(ui.packageText);
  check(isDeepStrictEqual(uiPackage.evidence, ui.evidence), 'UI_PACKAGE_PARITY');
  const cli = invoke('terminal-inspect', uiRecords);
  const cliPackage = invoke('terminal-inspect-package', ui.packageText);
  const agent = invoke('agent', { protocolVersion: 1, requestId: 'request:inspect',
    method: 'candidates.terminal.inspect', arguments: [uiRecords] });
  const agentPackage = invoke('agent', { protocolVersion: 1, requestId: 'request:package',
    method: 'candidates.terminal.inspect-package', arguments: [ui.packageText] });
  check(agent.ok && agentPackage.ok && isDeepStrictEqual(cli, ui.evidence) &&
    isDeepStrictEqual(agent.value, ui.evidence) && isDeepStrictEqual(cliPackage, uiPackage) &&
    isDeepStrictEqual(agentPackage.value, uiPackage), 'INSPECTION_PARITY');
  const controller = new AbortController(); controller.abort();
  await checkReject(() => sdk.runDeclaredCandidateTerminal(request, controller.signal), 'CANCELLED');
  let rejectedPackage = false;
  try { await host.inspectCandidateTerminalResearchPackage(ui.packageText.replace('candidate-terminal-hypothesis-evidence', 'tampered')); }
  catch { rejectedPackage = true; }
  check(rejectedPackage, 'TAMPER_PACKAGE_ACCEPTED');
  rawEvidence = { ui: JSON.stringify(ui), reopened: JSON.stringify(reopened), native: JSON.stringify(inspected),
    nativePackage: packageText, history: JSON.stringify(history), commands: JSON.stringify(rawCommands) };
  const rawSHA256 = Object.fromEntries(Object.entries(rawEvidence).map(([surface, text]) => [surface, sha(text)]));
  report = { sourceCommit: expected, probe, runId: process.env.GITHUB_RUN_ID, node: process.versions.node,
    image: process.env.ImageVersion, chrome: '158.0.8127.88', profileSHA256: sha(readFileSync(profilePath)),
    buildFiles: built.files, buildManifestSHA256: built.manifestSHA256, buildIdentity, binding, rawSHA256,
    uiProjectId: ui.id, uiRecordSHA256: uiRecord.sha256, nativeRecordSHA256: saved.recordSHA256,
    importedParentSHA256: history.entries[1].record.parent.sha256, executionKind: 'native',
    compiler: null, syntheticOnly: true, uiSaveReopen: true, packageInertRestore: true,
    cloneRejected: true, tamperRejected: true, staleRevisionRejected: true, cliAgentInspectionParity: true,
    scientificQualification: false };
} catch (error) {
  failure = error;
  console.error('CANDIDATE_TERMINAL_EVIDENCE_PRIMARY=' + String(error?.message ?? 'unknown').slice(0, 300));
  console.error('CANDIDATE_TERMINAL_EVIDENCE_BROWSER_DIAGNOSTICS=' + JSON.stringify(browserDiagnostics));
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
  console.log('CANDIDATE_TERMINAL_EVIDENCE_CLEANUP=' + JSON.stringify(cleanup));
}
if (failure) throw failure;
check(cleanup.browserExitObserved && cleanup.browserGroup !== 'failed' && cleanup.serverExitObserved && cleanup.tempRemoved, 'CLEANUP');
for (const [surface, text] of Object.entries(rawEvidence))
  console.log('CANDIDATE_TERMINAL_EVIDENCE_RAW=' + JSON.stringify({ surface, sha256: sha(text), text }));
console.log('CANDIDATE_TERMINAL_EVIDENCE_RESULT=' + JSON.stringify({ ...report, cleanup }));
