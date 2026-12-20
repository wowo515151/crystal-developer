// Hosted only. Real documented workbench, one authored PubChem response, native IDB.
import { createHash } from 'node:crypto';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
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
const profilePath = 'solver-pipeline/hosted-d-model-failure/profile.json';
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
  const text = id => el(id).textContent, p = name => el('workbench-chain-d-' + name);
  await wait(() => document.getElementById('workbench-chain-d-run') &&
    document.getElementById('workbench-chain-f-status')?.textContent.startsWith('Source studies loaded.'));
  check(location.pathname === '/crystal-developer/' && text('project-state').startsWith('No project open.'), 'APP_IDENTITY');
  el('molecule-query').value = '11'; el('molecule-search').click();
  await wait(() => el('molecule-result').options.length === 1 && !el('molecule-search').disabled);
  check(el('molecule-result').value === '11', 'SEARCH_SELECTION');
  el('molecule-result').dispatchEvent(new Event('change')); el('molecule-load').click();
  await wait(() => !el('chain-a-use').disabled);
  const sdf = text('molecule-raw');
  check(sdf.includes('Authored line 3D') && text('molecule-data').includes('Embedded CID matches'), 'CAPTURE');
  el('chain-a-use').click(); await wait(() => p('capture-cid').options.length === 1);
  check(p('capture-cid').value === '11', 'CID');
  p('prepare-capture').click(); await wait(() => p('capture-status').textContent.startsWith('Prepared CID 11'));
  p('sites').value = 'C3,C2,C1'; p('cutoff').value = '2.01'; p('modes').value = '1';
  p('run-capture').click(); await wait(() => p('status').textContent.startsWith('Result retained.') ||
    p('status').textContent.startsWith('Operation rejected:'));
  check(p('status').textContent.startsWith('Result retained.') &&
    p('metrics').textContent.includes('split a degenerate eigenvalue group'), 'DOMAIN_DIAGNOSTIC');
  const mapping = JSON.parse(p('mapping').textContent);
  check(mapping.edges.length === 3 && JSON.stringify(mapping.mapping.map(m => [m.sourceId,m.sourceIndex,m.modelIndex])) ===
    '[["C3",2,0],["C2",1,1],["C1",0,2]]', 'MAPPING');
  check(p('steps').textContent.includes('gnm') && p('steps').textContent.includes('failed') &&
    p('steps').textContent.includes('GNM_DEGENERATE_MODE_BOUNDARY'), 'FAILED_STEP');
  p('export').click(); await wait(() => p('status').textContent === 'Project JSON ready to copy.');
  const portable = p('project').value;
  const failed = JSON.parse(portable).revisions.at(-1).document.authoredRecords[0].result;
  const { chainAView } = await import('/crystal-developer/apps/web/owned-workbench/entry.mjs');
  const capture = chainAView.retainedCapture('11');
  check(capture.sdf === sdf && JSON.stringify(failed.inputs.record.capture) === JSON.stringify(capture) &&
    failed.results[1].status === 'failed' && failed.results[1].code === 'GNM_DEGENERATE_MODE_BOUNDARY' &&
    !failed.results[1].artifact && !failed.results[1].receipt, 'FAILED_BINDING');
  el('title').value = 'Authored D failure project'; el('create').click();
  await wait(() => text('project-state').includes('indexeddb'));
  const id = el('project-id').value;
  check(id.startsWith('project:') && text('project-state').includes('revision 1'), 'PROJECT');
  p('save-evidence').click();
  await wait(() => p('status').textContent.startsWith('Native D evidence and build binding retained'));
  check(text('project-state').includes('revision 2'), 'FAILED_SAVE');
  p('modes').value = '2'; p('compare').click();
  await wait(() => p('status').textContent.startsWith('Comparison completed.') ||
    p('status').textContent.startsWith('Operation rejected:'));
  check(p('status').textContent.startsWith('Comparison completed.') && !p('metrics').textContent.includes('Model withheld'), 'RECOVERY');
  p('save-evidence').click(); await wait(() => p('status').textContent.startsWith('Native D evidence and build binding retained'));
  check(text('project-state').includes('revision 3'), 'RECOVERY_SAVE');
  el('export-chain-project-text').click(); await wait(() => el('retained-project-text').value.length > 0);
  const workspace = JSON.parse(el('retained-project-text').value);
  const records = workspace.revisions.at(-1).document.authoredRecords.filter(row =>
    row.kind === 'retained-chain-evidence' && row.owner === 'chain-d');
  check(records.length === 2 && workspace.runs.length === 0 &&
    workspace.revisions.every(row => row.document.source.source === ''), 'DATA_ONLY');
  const original = JSON.parse(records[0].packageText).entries.find(row => row.id === 'project').data;
  const recovered = JSON.parse(JSON.parse(records[1].packageText).entries.find(row => row.id === 'project').data)
    .revisions.at(-1).document.authoredRecords[0].result;
  check(JSON.stringify(JSON.parse(original).revisions.at(-1).document.authoredRecords[0].result) === JSON.stringify(failed) &&
    recovered.results[1].status === 'succeeded' && !!recovered.results[1].artifact &&
    JSON.stringify(recovered.inputs.record) === JSON.stringify(failed.inputs.record), 'PRESERVED');
  check(globalThis.__ownedParityCalls.length === 1, 'NO_REFETCH');
  return { capture, result: failed, project: portable, recovered, records: records.map(r => r.sha256),
    projectId: id, providerCalls: globalThis.__ownedParityCalls.length };
}

const tempPrefix = 'owned-d-model-failure-';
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
  check(built.files === 173, 'BUILD_COUNT');
  const manifestBytes = readFileSync(join(built.output, 'workbench-build.json'));
  check(sha(manifestBytes) === built.manifestSHA256, 'BUILD_MANIFEST');
  const manifest = JSON.parse(manifestBytes), identity = manifest.identityInputs;
  check(identity.format === 'owned-workbench-build@1' && identity.nodeVersion === process.version &&
    identity.builderSHA256 === sha(readFileSync('scripts/build-owned-workbench.mjs')) &&
    manifest.files.length === 172 && identity.files.length === 171, 'BUILD_IDENTITY_INPUTS');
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
  check(buildIdentity.sha256 === '5a2a5623a36db389086aad1cf50aed187b1b1603592d09f42e5219219c04cde4', 'BUILD_IDENTITY');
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
  check(ready.url === url && ready.files === 172 && ready.manifestSHA256 === built.manifestSHA256, 'SERVER_IDENTITY');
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
  check(first?.providerCalls === 1 && first.result?.results[1]?.code === 'GNM_DEGENERATE_MODE_BOUNDARY' &&
    first.recovered?.results[1]?.status === 'succeeded', 'BROWSER_HANDOFF');
  const fixture = join(temp, 'authored-data.json'), receipt = join(temp, 'native-evidence.json');
  writeFileSync(fixture, JSON.stringify({ capture: first.capture, result: first.result, project: first.project }), { flag: 'wx' });
  const run = spawnSync(process.execPath, ['--experimental-strip-types','--test','--test-concurrency=1',
    '--test-reporter=tap','tests/native-acquired-d-model-failure-sdk-agent.test.mjs'], {
    encoding: 'utf8', timeout: 60000, maxBuffer: 1048576,
    env: { PATH: process.env.PATH ?? '', CRYSTAL_D_FAILURE_INPUT: fixture, CRYSTAL_D_FAILURE_EVIDENCE: receipt }
  });
  const stdout = run.stdout ?? '';
  if (run.status !== 0) {
    const phase = stdout.match(/D_FAILURE_PHASE [A-Z]+/)?.[0] ?? 'NO_PHASE';
    const frame = stdout.match(/native-acquired-d-model-failure-sdk-agent\.test\.mjs:\d+:\d+/)?.[0] ?? 'NO_FRAME';
    const diagnostic = stdout.match(/\b(ERR_[A-Z_]+|ENOENT|EACCES)\b/)?.[0] ?? 'UNCLASSIFIED';
    throw Error('NATIVE_TEST_' + run.status + '_' + phase + '_' + frame + '_' + diagnostic);
  }
  const counts = Object.fromEntries(['tests','pass','fail','cancelled','skipped','todo'].map(key =>
    [key, Number(stdout.match(new RegExp('^# ' + key + ' ([0-9]+)\\s*$','m'))?.[1] ?? -1)]));
  check(counts.tests === 1 && counts.pass === 1 && ['fail','cancelled','skipped','todo'].every(k => counts[k] === 0), 'NATIVE_COUNTS');
  const data = JSON.parse(readFileSync(receipt,'utf8'));
  for (const [path, hash] of Object.entries(data.graph)) check(pins.get(path) === hash, 'NATIVE_GRAPH_' + path);
  check(['packages/chains/src/chain-d-acquired.ts','packages/chains/src/chain-comparison-sdk-service.ts',
    'apps/headless/src/r1-native.ts','apps/headless/src/workbench-automation.ts',
    'packages/runner/src/bridge.ts','dataviewer/solvers/adapters/first-party-gnm-core.mjs']
    .every(path => Object.hasOwn(data.graph,path)), 'NATIVE_REQUIRED_GRAPH');
  check(data.sourceSHA256 === first.capture.sha256 && data.definitionSHA256 === first.result.definitionSHA256 &&
    data.inputsSHA256 === first.result.inputsSHA256 && data.projectionSHA256 === first.result.results[0].artifact.sha256 &&
    data.modelStatus === 'failed' && data.modelCode === 'GNM_DEGENERATE_MODE_BOUNDARY' &&
    data.modelArtifact === null && data.modelReceipt === null && data.inspectedUntrusted &&
    data.subsequentSucceeded && data.networkCalls === 0, 'NATIVE_PARITY');
  report = { sourceCommit: expected, probe, runId: process.env.GITHUB_RUN_ID, node: process.versions.node,
    image: process.env.ImageVersion, chrome: '158.0.8127.88', profileSHA256: sha(readFileSync(profilePath)),
    buildFiles: built.files, buildManifestSHA256: built.manifestSHA256, buildIdentity,
    sourceSHA256: data.sourceSHA256, definitionSHA256: data.definitionSHA256, inputsSHA256: data.inputsSHA256,
    projectionSHA256: data.projectionSHA256, modelStatus: data.modelStatus, modelCode: data.modelCode,
    modelArtifact: null, modelReceipt: null, records: first.records, projectId: first.projectId,
    providerCalls: first.providerCalls, nativeNetworkCalls: data.networkCalls, nativeGraphFiles: Object.keys(data.graph).length,
    generatedValidatorSHA256: data.generatedValidatorSHA256, generatedSDKDeclarationSHA256: data.generatedSDKDeclarationSHA256,
    inspectedUntrusted: true, subsequentSucceeded: true, counts };
} catch (error) {
  failure = error;
  console.error('OWNED_D_MODEL_FAILURE_PRIMARY=' + String(error?.stack ?? error).slice(0, 2000));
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
  console.log('OWNED_D_MODEL_FAILURE_CLEANUP=' + JSON.stringify(cleanup));
}
if (failure) throw failure;
check(cleanup.browserExitObserved && cleanup.browserGroup !== 'failed' && cleanup.serverExitObserved && cleanup.tempRemoved, 'CLEANUP');
console.log('OWNED_D_MODEL_FAILURE_RESULT=' + JSON.stringify({ ...report, cleanup }));
