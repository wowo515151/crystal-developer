// Hosted only. Real documented workbench, one authored NOMAD response, native IDB.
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
const profilePath = 'solver-pipeline/hosted-owned-e-command/profile.json';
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
  const text = id => el(id).textContent, p = name => el('workbench-chain-e-' + name);
  const wait = async (phase, test) => { const end = performance.now() + 15000;
    while (!test()) { check(performance.now() < end, 'TIMEOUT_' + phase); await new Promise(r => setTimeout(r, 25)); } };
  await wait('READY', () => document.getElementById('workbench-chain-e-nomad-search') &&
    document.getElementById('workbench-chain-f-status')?.textContent.startsWith('Source studies loaded.'));
  check(location.pathname === '/crystal-developer/' && text('project-state').startsWith('No project open.'), 'APP');
  el('title').value = 'Authored E command handoff'; el('create').click();
  await wait('CREATE', () => text('project-state').includes('indexeddb'));
  const id = el('project-id').value;
  p('nomad-query').value = 'ZnO'; p('nomad-search').click();
  await wait('SEARCH', () => p('nomad-results').options.length === 1);
  p('nomad-load').click(); await wait('LOAD', () => !p('nomad-save').disabled);
  p('nomad-save').click(); await wait('SOURCE', () => p('nomad-status').textContent.startsWith('Source retained.'));
  p('h').value = '1'; p('k').value = '0'; p('l').value = '0'; p('nomad-run').click();
  await wait('RUN', () => p('status').textContent.startsWith('Native chain completed.'));
  const plane = JSON.parse(p('plane').textContent), mapping = JSON.parse(p('mapping').textContent);
  check(Math.abs(plane.dSpacingAngstrom - 4) <= 1e-10 && mapping.periodicAxes.join() === '1,1,1' &&
    mapping.mapping.map(x => x.element).join() === 'Zn,O', 'PLANE');
  p('save-evidence').click(); await wait('SAVE', () => p('status').textContent.startsWith('Native E evidence and build binding retained'));
  check(text('project-state').includes('revision 3') && text('project-state').includes('indexeddb'), 'SAVE_STATE');
  el('export-chain-project-text').click();
  await wait('EXPORT', () => el('retained-project-text').value.length > 0);
  return { id, projectText: el('retained-project-text').value, spacing: plane.dSpacingAngstrom,
    providerCalls: globalThis.__ownedParityCalls.length };
}
const tempPrefix = 'owned-e-command-';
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
  check(built.files === 168, 'BUILD_COUNT');
  const manifestBytes = readFileSync(join(built.output, 'workbench-build.json'));
  check(sha(manifestBytes) === built.manifestSHA256, 'BUILD_MANIFEST');
  const manifest = JSON.parse(manifestBytes), identity = manifest.identityInputs;
  check(identity.format === 'owned-workbench-build@1' && identity.nodeVersion === process.version &&
    identity.builderSHA256 === sha(readFileSync('scripts/build-owned-workbench.mjs')) &&
    manifest.files.length === 167 && identity.files.length === 166, 'BUILD_IDENTITY_INPUTS');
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
  check(ready.url === url && ready.files === 167 && ready.manifestSHA256 === built.manifestSHA256, 'SERVER_IDENTITY');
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
  check(first?.id?.startsWith('project:') && first.providerCalls === 3, 'BROWSER_HANDOFF');
  const envelope = JSON.parse(first.projectText);
  // The authored test never sends editor program text or executed runs to the command.
  check(envelope.id === first.id && envelope.runs.length === 0 &&
    envelope.revisions.every(row => row.document.source.source === ''), 'DATA_ONLY_FIXTURE');
  const document = envelope.revisions.at(-1).document;
  const records = document.authoredRecords.filter(row => row.kind === 'retained-chain-evidence' && row.owner === 'chain-e');
  check(records.length === 1, 'RETAINED_RECORD');
  const record = records[0], pkg = JSON.parse(record.packageText);
  const portable = pkg.entries.find(row => row.id === 'project').data;
  const browserResult = JSON.parse(portable).revisions.at(-1).document.authoredRecords[0].result;
  const commandPath = join(built.output, 'apps/headless/commands/chain-e-replay.mjs');
  const invoke = (operation, digest, input) => spawnSync(process.execPath, [commandPath, operation, digest], {
    input, encoding: 'utf8', timeout: 65000, maxBuffer: 18 * 1024 * 1024
  });
  function success(child, phase) {
    check(child.status === 0 && !child.error, phase + '_EXIT_' + child.status + '_' + String(child.stderr ?? '').slice(0, 100));
    return JSON.parse(child.stdout);
  }
  const inspected = success(invoke('inspect', record.sha256, first.projectText), 'INSPECT');
  check(inspected.trust === 'integrity-checked-untrusted' && inspected.storage === 'memory-only' &&
    inspected.fetchPolicy === 'deny-all-fetch' && inspected.fetchAttempts === 0 &&
    isDeepStrictEqual(inspected.build, buildIdentity) && inspected.definitionSHA256 === browserResult.definitionSHA256 &&
    inspected.inputsSHA256 === browserResult.inputsSHA256 && !Object.hasOwn(inspected, 'projectText'), 'INSPECT_BINDING');
  const bad = invoke('inspect', '0'.repeat(64), first.projectText);
  check(bad.status !== 0 && String(bad.stderr).includes('CHAIN_E_COMMAND_REJECTED'), 'UNKNOWN_RECORD');
  const oversized = invoke('inspect', record.sha256, ' '.repeat(8 * 1024 * 1024 + 1));
  check(oversized.status !== 0 && String(oversized.stderr).includes('PROJECT_BYTE_LIMIT'), 'INPUT_LIMIT');
  const replayed = success(invoke('recalculate', record.sha256, first.projectText), 'RECALCULATE');
  check(replayed.comparison.state === 'exact-binding-match' && replayed.save === 'unsaved-memory' &&
    replayed.fetchPolicy === 'deny-all-fetch' && replayed.fetchAttempts === 0 &&
    replayed.receipts.length === 1 && replayed.receipts[0].trust === 'integrity-checked-untrusted', 'REPLAY_RECEIPT');
  const output = JSON.parse(replayed.projectText);
  check(output.id === envelope.id && output.revision === envelope.revision + 1 &&
    isDeepStrictEqual(output.revisions.slice(0, envelope.revisions.length), envelope.revisions), 'ORIGINAL_PRESERVED');
  const next = replayed.comparison.next;
  check(next.definitionSHA256 === browserResult.definitionSHA256 && next.inputsSHA256 === browserResult.inputsSHA256 &&
    next.referenceSHA256 === browserResult.inputs.record.externalReference.recordSHA256 , 'BROWSER_BINDING');
  const artifacts = browserResult.results.map(row => row.artifact.sha256);
  check(isDeepStrictEqual(next.nodes.map(row => row.artifactSHA256), artifacts), 'ARTIFACT_BINDING');
  const reopened = success(invoke('inspect', record.sha256, replayed.projectText), 'REOPEN');
  check(reopened.container.revision === output.revision && reopened.trust === 'integrity-checked-untrusted' &&
    reopened.fetchPolicy === 'deny-all-fetch' && reopened.fetchAttempts === 0, 'REOPEN_BINDING');
  report = { sourceCommit: expected, probe, runId: process.env.GITHUB_RUN_ID, node: process.versions.node,
    image: process.env.ImageVersion, chrome: '158.0.8127.88', profileSHA256: sha(readFileSync(profilePath)),
    buildFiles: built.files, buildManifestSHA256: built.manifestSHA256, buildIdentity, origin: url,
    project: { id: envelope.id, originalRevision: envelope.revision, nextRevision: output.revision,
      originalSHA256: sha(first.projectText), nextSHA256: sha(replayed.projectText), sourceProgramTextEmpty: true,
      recordSHA256: record.sha256, packageSHA256: record.packageSHA256 },
    comparison: replayed.comparison, receiptSHA256: replayed.receipts[0].sha256, save: replayed.save,
    spacingAngstrom: first.spacing, tolerance: 1e-10, providerCallsBeforeExport: first.providerCalls,
    commandFetchPolicy: replayed.fetchPolicy, commandFetchAttempts: [inspected.fetchAttempts, replayed.fetchAttempts, reopened.fetchAttempts],
    originalRevisionsPreserved: true, unknownRecordRejected: true, oversizedRejected: true,
    inertReinspection: reopened.trust };
} catch (error) {
  failure = error;
  console.error('OWNED_E_COMMAND_PRIMARY=' + String(error?.stack ?? error).slice(0, 2000));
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
  console.log('OWNED_E_COMMAND_CLEANUP=' + JSON.stringify(cleanup));
}
if (failure) throw failure;
check(cleanup.browserExitObserved && cleanup.browserGroup !== 'failed' && cleanup.serverExitObserved && cleanup.tempRemoved, 'CLEANUP');
console.log('OWNED_E_COMMAND_RESULT=' + JSON.stringify({ ...report, cleanup }));
