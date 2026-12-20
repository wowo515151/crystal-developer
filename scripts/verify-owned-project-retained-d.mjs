// Hosted only. Drive the documented application through its real controls.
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
const profilePath = 'solver-pipeline/hosted-owned-project-retained-d/profile.json';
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

// Evaluated on the actual page after navigation. No mount or private state is replaced.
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


  el('title').value = 'Authored retained D'; el('create').click();
  await wait(() => text('project-state').includes('indexeddb'));
  const id = el('project-id').value;
  check(id.startsWith('project:') && text('project-state').includes('revision 1'), 'CREATE_PROJECT');
  el('workbench-chain-d-save-evidence').click();
  await wait(() => text('workbench-chain-d-status').startsWith('Evidence retained in ' + id));
  check(text('project-state').includes('revision 2') && text('project-state').includes('indexeddb') &&
    text('workbench-chain-d-status').includes('durable'), 'SAVE_INDEXEDDB');
  check(globalThis.__ownedParityCalls.length === 1, 'PROVIDER_COUNT');
  globalThis.__ownedBeforeReload = true;
  return { id, capture, browserResult, mapping, eigen: values('GNM positive eigenvalue'),
    fluctuations: values('GNM relative fluctuation site'), providerCalls: globalThis.__ownedParityCalls.length };
}

// Fresh page realm, same browser profile and exact origin. Reopen via the normal UI.
async function reopened(expected) {
  const check = (value, code) => { if (!value) throw Error(code); };
  const el = id => { const node = document.getElementById(id); check(node, 'MISSING_' + id); return node; };
  const text = id => el(id).textContent;
  const wait = async predicate => {
    const until = performance.now() + 15000;
    while (!predicate()) { check(performance.now() < until, 'REOPEN_TIMEOUT'); await new Promise(r => setTimeout(r, 25)); }
  };
  const digest = async value => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value))),
    b => b.toString(16).padStart(2, '0')).join('');
  const { canonical } = await import('/crystal-developer/packages/imports/src/json.js');
  const same = (a,b) => canonical(a) === canonical(b);
  await wait(() => document.getElementById('workbench-chain-d-run') &&
    document.getElementById('workbench-chain-f-status')?.textContent.startsWith('Source studies loaded.'));
  check(location.pathname === '/crystal-developer/' && !globalThis.__ownedBeforeReload &&
    text('project-state').startsWith('No project open.') && globalThis.__ownedParityCalls.length === 0, 'FRESH_REALM');
  check(el('workbench-chain-d-capture-cid').options.length === 0 &&
    el('workbench-chain-d-prepare-capture').disabled && el('workbench-chain-d-run-capture').disabled &&
    el('workbench-chain-d-compare').disabled && el('workbench-chain-d-save-evidence').disabled &&
    !el('workbench-chain-d-run').disabled, 'NO_INITIAL_AUTHORITY');
  el('project-id').value = expected.id; el('open').click();
  await wait(() => text('project-state').startsWith(expected.id + ' · revision 2') && text('project-state').includes('indexeddb'));
  el('inspect-chain-evidence').click();
  await wait(() => el('retained-chain-select').options.length === 1);
  const rows = JSON.parse(text('retained-chain-data'));
  check(rows.length === 1 && rows[0].owner === 'chain-d' && rows[0].trust === 'integrity-checked-untrusted' &&
    rows[0].originClaim === 'native-produced-in-session', 'RETAINED_TRUST');
  el('show-chain-package').click();
  await wait(() => el('retained-chain-package').value.length > 0);
  const packageText = el('retained-chain-package').value, pkg = JSON.parse(packageText);
  check(await digest(packageText) === rows[0].packageSHA256, 'PACKAGE_HASH');
  const project = pkg.entries.find(row => row.id === 'project' && row.kind === 'evidence').data;
  const source = pkg.entries.find(row => row.id === 'source').data;
  const inputs = pkg.entries.find(row => row.id === 'inputs').data;
  const events = pkg.entries.find(row => row.id === 'events').data;
  const result = JSON.parse(project).revisions.at(-1).document.authoredRecords[0].result;
  check(same(result, expected.browserResult) && same(result.inputs.record.capture, expected.capture) &&
    await digest(expected.capture.sdf) === expected.capture.sha256 &&
    same(source, result.inputs.record.source) && same(inputs.definition, result.definition) &&
    inputs.inputsSHA256 === result.inputsSHA256, 'RESULT_BINDING');
  check(rows[0].binding.definitionSHA256 === result.definitionSHA256 &&
    rows[0].binding.inputsSHA256 === result.inputsSHA256 &&
    same(events.map(e => [e.id,e.outputSHA256]), result.results.map(n => [n.id,n.artifact?.sha256 ?? null])), 'ARTIFACT_BINDING');
  el('retained-project-text').value = ''; el('export-chain-project-text').click();
  await wait(() => el('retained-project-text').value.length > 0);
  const savedProject = JSON.parse(el('retained-project-text').value);
  const retained = savedProject.revisions.at(-1).document.authoredRecords.filter(row => row.kind === 'retained-chain-evidence');
  check(retained.length === 1 && retained[0].packageText === packageText &&
    retained[0].sha256 === rows[0].sha256, 'PROJECT_EXPORT');
  el('workbench-chain-d-project').value = project; el('workbench-chain-d-reopen').click();
  await wait(() => text('workbench-chain-d-status').startsWith('Imported evidence inspected.'));
  check(text('workbench-chain-d-identity').startsWith('Imported, untrusted') &&
    el('workbench-chain-d-prepare-capture').disabled && el('workbench-chain-d-run-capture').disabled &&
    el('workbench-chain-d-compare').disabled && el('workbench-chain-d-save-evidence').disabled &&
    el('workbench-chain-d-capture-cid').options.length === 0 && !el('workbench-chain-d-run').disabled &&
    globalThis.__ownedParityCalls.length === 0, 'INERT_INSPECTION');
  return { projectId: expected.id, revision: savedProject.revision, recordSHA256: rows[0].sha256,
    packageSHA256: rows[0].packageSHA256, inputsSHA256: result.inputsSHA256,
    definitionSHA256: result.definitionSHA256, artifacts: events.map(e => e.outputSHA256),
    trust: rows[0].trust, sourceSHA256: result.inputs.record.source.sha256,
    captureSHA256: expected.capture.sha256, providerCalls: globalThis.__ownedParityCalls.length };
}
const tempPrefix = 'owned-project-retained-d-';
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
  check(built.files === 165 && built.manifestSHA256 ===
    'c09f92542e5d7c7671e60ee59d24dc64e06ba980818f7a5201481afff85acb8d', 'BUILD_IDENTITY');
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
  check(ready.url === url && ready.files === 164 && ready.manifestSHA256 === built.manifestSHA256, 'SERVER_IDENTITY');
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

  const evaluated = await command('Runtime.evaluate', { expression: '(' + initial.toString() + ')()', awaitPromise: true, returnByValue: true });
  const first = evaluated.result.value;
  check(first?.id?.startsWith('project:') && first.providerCalls === 1, 'INITIAL_HANDOFF');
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
  check(fresh, 'RELOAD_TIMEOUT');
  const second = await command('Runtime.evaluate', { expression: '(' + reopened.toString() + ')(' + JSON.stringify(first) + ')',
    awaitPromise: true, returnByValue: true });
  const evidence = second.result.value;
  check(evidence?.projectId === first.id && evidence.providerCalls === 0, 'REOPEN_HANDOFF');
  report = { sourceCommit: expected, probe, runId: process.env.GITHUB_RUN_ID, node: process.versions.node,
    image: process.env.ImageVersion, chrome: '158.0.8127.88', profileSHA256: sha(readFileSync(profilePath)),
    buildFiles: built.files, buildManifestSHA256: built.manifestSHA256, origin: url, evidence,
    mapping: first.mapping, eigen: first.eigen, fluctuations: first.fluctuations,
    authoredProviderCallsBeforeReload: first.providerCalls, tolerance: 1e-10 };
  console.log('OWNED_RETAINED_D_HANDOFF=' + JSON.stringify({ capture: first.capture, browserResult: first.browserResult }));
} catch (error) {
  failure = error;
  console.error('OWNED_RETAINED_D_PRIMARY=' + String(error?.stack ?? error).slice(0, 2000));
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
  console.log('OWNED_RETAINED_D_CLEANUP=' + JSON.stringify(cleanup));
}
if (failure) throw failure;
check(cleanup.browserExitObserved && cleanup.browserGroup !== 'failed' && cleanup.serverExitObserved && cleanup.tempRemoved, 'CLEANUP');
console.log('OWNED_RETAINED_D_RESULT=' + JSON.stringify({ ...report, cleanup }));
