// GitHub-hosted only. Real owned workbench, native issuance and inert custody.
import { createHash } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { isDeepStrictEqual } from 'node:util';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';
import { ownedWorkbenchPort } from './serve-owned-workbench.mjs';

const check = (v, code) => { if (!v) throw Error(code); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
  /^[0-9a-f]{40}$/.test(expected) && process.env.GITHUB_SHA === expected &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(probe) &&
  process.env.GITHUB_RUN_ATTEMPT === '1' && process.versions.node === '24.22.3' &&
  process.env.ImageVersion === '20261129.29.1', 'HOST_IDENTITY');
const profilePath = 'solver-pipeline/hosted-candidate-screen-custody/profile.json';
const profile = JSON.parse(readFileSync(profilePath, 'utf8'));
for (const item of [...profile.files, ...profile.assets])
  check(sha(readFileSync(item.path)) === item.sha256, 'SOURCE_PIN_' + item.path);
const chrome = '/opt/google/chrome/google-chrome';
check(execFileSync(chrome, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim() ===
  'Google Chrome 158.0.8127.88', 'CHROME_IDENTITY');

async function exercise() {
  const check = (v, code) => { if (!v) throw Error(code); };
  const el = id => { const v = document.getElementById(id); check(v, 'MISSING_' + id); return v; };
  const p = name => { const v = document.querySelector('#candidate-proposals-panel [data-' + name + ']'); check(v, 'MISSING_' + name); return v; };
  const wait = async (phase, predicate) => {
    const until = performance.now() + 15000;
    while (!predicate()) { check(performance.now() < until, 'UI_TIMEOUT_' + phase); await new Promise(r => setTimeout(r, 25)); }
  };
  await wait('APP', () => document.querySelector('#candidate-proposals-panel [data-load]') &&
    document.getElementById('workbench-chain-f-status')?.textContent.startsWith('Source studies loaded.') && !el('create').disabled);
  el('title').value = 'Screen custody qualification'; el('create').click();
  await wait('CREATE', () => el('project-state').textContent.includes('revision 1'));
  const id = el('project-id').value;
  p('load').click(); await wait('LOAD', () => p('selection').options.length === 2 && !p('load').disabled);
  p('selection').selectedIndex = 0; p('selection').dispatchEvent(new Event('change'));
  p('run').value = 'run:screen-custody'; p('seed').value = 'seed:screen-custody';
  p('screen').click(); await wait('SCREEN', () => p('cancel').disabled);
  check(p('status').textContent.startsWith('Scoped screening abstained:') && !p('save-screen').disabled, 'SCREEN');
  p('save-screen').click(); await wait('SAVE', () => p('status').textContent.startsWith('Screening evidence committed'));
  check(el('project-state').textContent.includes('revision 2') && el('project-state').textContent.includes('indexeddb'), 'CAS');
  p('inspect-screen').click(); await wait('INSPECT', () => p('status').textContent.startsWith('Saved screening evidence is'));
  const evidence = JSON.parse(p('result').textContent);
  check(evidence.authority === 'none' && evidence.executed === false && evidence.entries.length === 1 &&
    evidence.entries[0].status === 'integrity-checked-untrusted', 'INSPECT');
  p('export-screen').click(); await wait('EXPORT', () => p('package').value.length > 0);
  return { id, evidence, packageText: p('package').value };
}
async function reopen(id) {
  const check = (v, code) => { if (!v) throw Error(code); };
  const el = id => document.getElementById(id);
  const p = name => document.querySelector('#candidate-proposals-panel [data-' + name + ']');
  const wait = async (phase, predicate) => {
    const until = performance.now() + 15000;
    while (!predicate()) { check(performance.now() < until, 'REOPEN_TIMEOUT_' + phase); await new Promise(r => setTimeout(r, 25)); }
  };
  await wait('APP', () => p('load') && el('workbench-chain-f-status')?.textContent.startsWith('Source studies loaded.') && !el('open').disabled);
  check(el('project-state').textContent.startsWith('No project open.'), 'FRESH_REALM');
  el('project-id').value = id; el('open').click();
  await wait('OPEN', () => el('project-state').textContent.startsWith(id + ' · revision 2'));
  p('inspect-screen').click(); await wait('INSPECT', () => p('status').textContent.startsWith('Saved screening evidence is'));
  check(p('save-screen').disabled, 'NO_REOPEN_AUTHORITY');
  return JSON.parse(p('result').textContent);
}

const prefix = 'candidate-screen-custody-', temp = mkdtempSync(join(process.env.RUNNER_TEMP, prefix));
let browser, server, socket, failure, report;
const phases = Object.freeze(['BOOTSTRAP', 'BUILD', 'SERVER', 'BROWSER_START', 'UI', 'REOPEN', 'NATIVE', 'LINEAGE', 'CLEANUP']);
let phase = 'BOOTSTRAP';
const cleanup = { browser: false, server: false, temporary: false };
const exited = child => new Promise(resolve => {
  if (!child || child.exitCode !== null || child.signalCode !== null) return resolve(true);
  const timer = setTimeout(() => resolve(false), 3000);
  child.once('exit', () => { clearTimeout(timer); resolve(true); });
});
try {
  phase = 'BUILD';
  const built = buildOwnedWorkbench(join(temp, 'build'));
  phase = 'SERVER';
  const url = 'http://127.0.0.1:' + ownedWorkbenchPort + '/crystal-developer/';
  server = spawn(process.execPath, ['scripts/serve-owned-workbench.mjs', built.output, built.manifestSHA256],
    { stdio: ['ignore','pipe','pipe'] });
  const ready = await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(Error('SERVER_TIMEOUT')), 5000); let text = '';
    server.once('error', reject); server.once('exit', () => reject(Error('SERVER_EXIT')));
    server.stdout.on('data', chunk => { text += chunk; if (text.includes('\n')) {
      clearTimeout(timer); try { resolve(JSON.parse(text.trim())); } catch { reject(Error('SERVER_READY')); }
    } });
  });
  check(ready.url === url && ready.manifestSHA256 === built.manifestSHA256, 'SERVER_IDENTITY');
  phase = 'BROWSER_START';
  browser = spawn(chrome, ['--headless','--no-first-run','--no-default-browser-check','--disable-background-networking',
    '--disable-component-update','--disable-sync','--disable-extensions','--disable-gpu',
    '--proxy-server=http://127.0.0.1:9','--proxy-bypass-list=127.0.0.1',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--remote-debugging-address=127.0.0.1',
    '--remote-debugging-port=0','--user-data-dir=' + join(temp, 'chrome'),'about:blank'],
    { detached: true, stdio: ['ignore','ignore','ignore'] });
  let port;
  for (let i=0; i<100 && !port; i++) {
    check(browser.exitCode === null, 'CHROME_EXIT');
    try { port = Number(readFileSync(join(temp,'chrome','DevToolsActivePort'),'utf8').split('\n')[0]); } catch {}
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
  let sequence = 0;
  function command(method, params = {}) {
    const id = ++sequence;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => { socket.removeEventListener('message', receive); reject(Error('CDP_TIMEOUT')); }, 45000);
      function receive(event) {
        const packet = JSON.parse(String(event.data)); if (packet.id !== id) return;
        clearTimeout(timer); socket.removeEventListener('message', receive);
        if (packet.error || packet.result?.exceptionDetails) reject(Error('CDP_' + method));
        else resolve(packet.result);
      }
      socket.addEventListener('message', receive); socket.send(JSON.stringify({ id, method, params }));
    });
  }
  const evaluate = async (fn, value) => (await command('Runtime.evaluate', {
    expression: '(' + fn.toString() + ')(' + (value === undefined ? '' : JSON.stringify(value)) + ')',
    awaitPromise: true, returnByValue: true
  })).result.value;
  await command('Page.enable'); await command('Runtime.enable'); await command('Page.navigate', { url });
  for (let i=0; i<100; i++) {
    try { if ((await command('Runtime.evaluate', { expression: 'location.href', returnByValue: true })).result.value === url) break; } catch {}
    await sleep(100);
  }
  phase = 'UI';
  const ui = await evaluate(exercise);
  phase = 'REOPEN';
  const prior = (await command('Runtime.evaluate', { expression: 'performance.timeOrigin', returnByValue: true })).result.value;
  await command('Page.reload');
  let fresh = false;
  for (let i=0; i<150 && !fresh; i++) {
    try { fresh = (await command('Runtime.evaluate', { expression: 'performance.timeOrigin', returnByValue: true })).result.value !== prior; } catch {}
    if (!fresh) await sleep(100);
  }
  check(fresh, 'FRESH_REALM');
  check(isDeepStrictEqual(await evaluate(reopen, ui.id), ui.evidence), 'REOPEN_EQUAL');
  phase = 'NATIVE';
  const moduleAt = path => import(pathToFileURL(join(built.output, path)).href);
  const host = await moduleAt('apps/headless/src/candidate-screen-project.js');
  const sdk = await moduleAt('packages/chains/src/candidate-proposal-service.js');
  const projects = await moduleAt('packages/projects/src/owned-project-contracts.js');
  const storeModule = await moduleAt('packages/projects/src/store.js');
  const sessions = await moduleAt('apps/headless/src/project-session.js');
  const { sha256Text } = await moduleAt('packages/chains/src/sha256.js');
  const pkg = await host.inspectCandidateScreenResearchPackage(ui.packageText);
  check(isDeepStrictEqual(pkg.evidence, ui.evidence) && !pkg.imported && !pkg.executed, 'PACKAGE_INSPECTION');
  const native = JSON.parse(JSON.parse(ui.packageText).entries.find(e => e.id === 'entry:native-project').data);
  const initial = { ...native.revisions.at(-1).document, authoredRecords: [] };
  const store = projects.createOwnedProjectStore(new storeModule.MemoryProjectBackend(), {
    hash: sha256Text, timestamp: () => new Date().toISOString()
  });
  const id = 'project:screen-custody-native';
  const session = await sessions.WorkbenchProjectSession.open(store, id, 'Screen custody', initial);
  const request = { parentId: 'JVASP-8555', policyId: 'policy:JVASP-8555-Na-K', runId: 'run:screen-custody',
    seed: 'seed:screen-custody', budget: { maxCandidates: 2, maxTuples: 2, maxSiteVisits: 4 } };
  const live = await sdk.runDeclaredCandidateScreen(request);
  const save = (result, revision, parent = null, selected = () => true) =>
    host.saveCandidateScreenEvidence(session, result, id, revision, parent, selected);
  async function rejects(call) {
    try { await call(); } catch (e) { check(e.code === 'VALIDATION_FAILED', 'REJECTION_CODE'); return; }
    throw Error('EXPECTED_REJECTION');
  }
  await rejects(() => save(JSON.parse(JSON.stringify(live)), 1));
  await rejects(() => save(live, 1, null, () => false));
  const saved = await save(live, 1);
  check(saved.revision === 2 && saved.accepted === 'unsaved-memory' && saved.readback === 'verified-untrusted', 'NATIVE_SAVE');
  await rejects(() => save(live, 1));
  const evidence = await host.inspectCandidateScreenEvidence(session.document.authoredRecords);
  check(evidence.entries[0].record.sha256 === saved.recordSHA256 && evidence.authority === 'none', 'NATIVE_INSPECT');
  const tampered = JSON.parse(JSON.stringify(session.document.authoredRecords));
  tampered[0].result.screening.decisions[0].evaluationDisposition = 'qualified';
  check((await host.inspectCandidateScreenEvidence(tampered)).entries[0].status === 'invalid', 'TAMPER');
  phase = 'LINEAGE';
  const fresh = await sdk.runDeclaredCandidateScreen(request);
  const next = await save(fresh, 2, saved.recordSHA256);
  const history = await host.inspectCandidateScreenEvidence(session.document.authoredRecords);
  check(next.revision === 3 && history.entries[1].record.parent.sha256 === saved.recordSHA256 &&
    isDeepStrictEqual(history.entries[0], evidence.entries[0]), 'LINEAGE');
  const controller = new AbortController(); controller.abort();
  try { await sdk.runDeclaredCandidateScreen(request, controller.signal); throw Error('CANCEL_ACCEPTED'); }
  catch (e) { check(e.code === 'CANCELLED', 'CANCEL'); }
  report = { sourceCommit: expected, probe, runId: process.env.GITHUB_RUN_ID, profileSHA256: sha(readFileSync(profilePath)),
    buildManifestSHA256: built.manifestSHA256, browserSaveReopen: true, inertPackage: true,
    nativeCloneStaleTamperLineageCancel: true, scientificQualification: false };
} catch (error) { failure = error; }
finally {
  const failedPhase = phase;
  socket?.close();
  if (browser?.pid) { try { process.kill(-browser.pid, 'SIGKILL'); } catch {} cleanup.browser = await exited(browser); }
  if (server) { if (server.exitCode === null) server.kill('SIGTERM'); cleanup.server = await exited(server); }
  const actual = realpathSync(temp), parent = realpathSync(process.env.RUNNER_TEMP);
  check(dirname(actual) === parent && actual.startsWith(resolve(parent, prefix)), 'TEMP_CONTAINMENT');
  rmSync(actual, { recursive: true, force: true }); cleanup.temporary = true;
  if (failure) {
    check(phases.includes(failedPhase) && process.env.GITHUB_OUTPUT, 'PHASE_OUTPUT');
    appendFileSync(process.env.GITHUB_OUTPUT, 'phase=' + failedPhase + '\n');
  }
}
check(cleanup.browser && cleanup.server && cleanup.temporary, 'CLEANUP');
if (failure) process.exitCode = 1;
else console.log('CANDIDATE_SCREEN_CUSTODY=' + JSON.stringify({ ...report, cleanup }));
