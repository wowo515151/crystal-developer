import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';
import { sendLocalText } from './local-static-host.mjs';

const check = (condition, code) => { if (!condition) throw Error(code); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const profilePath = 'solver-pipeline/hosted-browser-deadline-ownership/profile.json';
const profile = JSON.parse(readFileSync(profilePath, 'utf8'));
const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
  /^[0-9a-f]{40}$/.test(expected) && process.env.GITHUB_SHA === expected &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(probe) &&
  process.env.GITHUB_RUN_ATTEMPT === '1' && process.versions.node === '24.22.3' &&
  process.env.ImageVersion === '20261129.29.1' && profile.version === 1, 'IDENTITY');
const chrome = '/opt/google/chrome/google-chrome';
check(execFileSync(chrome, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim() ===
  'Google Chrome 158.0.8127.88', 'BROWSER_VERSION');
for (const file of [...profile.files, ...profile.assets]) check(sha(readFileSync(file.path)) === file.sha256, 'SOURCE_PIN');
const manifest = JSON.parse(readFileSync('scripts/owned-workbench-manifest.json', 'utf8'));
const pins = new Set([...profile.files, ...profile.assets].map(file => file.path));
check([...manifest.modules, ...manifest.assets, ...manifest.notices, manifest.entry, manifest.html, manifest.style]
  .every(file => pins.has(file.path)), 'BUILD_INPUT_CLOSURE');
const workerPath = 'dataviewer/solvers/adapters/first-party-pair-distance-histogram-worker.mjs';
const corePath = 'dataviewer/solvers/adapters/first-party-pair-distance-histogram-core.mjs';
const coreLines = readFileSync(corePath, 'utf8').split(/\r?\n/);
const breakpointLine = coreLines.findIndex(line => line.includes('const firstPoint = input.coordinatesAngstrom[first]'));
check(breakpointLine >= 0, 'WORKER_BREAKPOINT');
const tempPrefix = 'browser-deadline-ownership-';
const temp = mkdtempSync(join(process.env.RUNNER_TEMP, tempPrefix));
const cleanup = { browserExitObserved: false, groupSignal: null, serverClosed: false, tempRemoved: false };
let browser, server, socket, timer, result, primary;
let phase = 'BUILD', origin;
const paused = new Map(), sessions = new Map(), commands = new Map();
let sequence = 0, attachedWorkers = 0, observedPauses = 0;
let rejectOutcome;
function command(method, params = {}, sessionId) {
  const id = ++sequence;
  return new Promise((resolveCommand, reject) => {
    const limit = setTimeout(() => { commands.delete(id); reject(Error('CDP_TIMEOUT')); }, 5000);
    commands.set(id, { resolve: value => { clearTimeout(limit); resolveCommand(value); },
      reject: error => { clearTimeout(limit); reject(error); } });
    socket.send(JSON.stringify({ id, method, params, ...(sessionId ? { sessionId } : {}) }));
  });
}
async function resume(sessionId) {
  const breakpoint = sessions.get(sessionId);
  check(breakpoint && paused.has(sessionId), 'RESUME_STATE');
  await command('Debugger.removeBreakpoint', { breakpointId: breakpoint }, sessionId);
  await command('Debugger.resume', {}, sessionId);
  paused.delete(sessionId); sessions.set(sessionId, null);
}
async function arm(sessionId) {
  check(sessions.has(sessionId) && !sessions.get(sessionId) && !paused.has(sessionId), 'ARM_STATE');
  const bp = await command('Debugger.setBreakpointByUrl', { url: origin + '/' + corePath, lineNumber: breakpointLine }, sessionId);
  sessions.set(sessionId, bp.breakpointId);
}
try {
  const built = buildOwnedWorkbench(join(temp, 'build'));
  const buildBytes = readFileSync(join(built.output, 'workbench-build.json'));
  check(sha(buildBytes) === built.manifestSHA256, 'BUILD_MANIFEST');
  const output = JSON.parse(buildBytes.toString('utf8')), routes = new Map();
  for (const item of output.files) {
    check(/^[A-Za-z0-9_./-]+$/.test(item.path) && item.path.split('/').every(p => p && p !== '.' && p !== '..'), 'OUTPUT_PATH');
    const bytes = readFileSync(join(built.output, item.path));
    check(bytes.length === item.bytes && sha(bytes) === item.sha256, 'OUTPUT_PIN');
    routes.set('/' + item.path, bytes);
  }
  const fixturePath = 'apps/web/chain-a-graph/browser-deadline-fixture.mjs';
  routes.set('/' + fixturePath, readFileSync(fixturePath));
  const html = routes.get('/index.html').toString('utf8');
  check(html.split('</body>').length === 2 && routes.has('/' + workerPath), 'HTML_WORKER_BINDING');
  routes.set('/index.html', Buffer.from(html.replace('</body>', '<script type="module" src="/' + fixturePath + '"></script>\n</body>')));
  const nonce = randomBytes(24).toString('hex');
  let accept;
  const outcome = new Promise((resolveOutcome, reject) => { accept = resolveOutcome; rejectOutcome = reject; });
  // Attach a rejection handler immediately while startup is in progress.
  void outcome.catch(() => {});
  server = createServer(async (request, response) => {
    if (request.headers.host !== new URL(origin).host) { response.writeHead(400); response.end(); return; }
    if (request.method === 'POST' && ['/__worker_control','/__worker_result'].includes(request.url)) {
      if (request.headers.origin !== origin || request.headers['x-fixture-nonce'] !== nonce) {
        response.writeHead(403); response.end(); return;
      }
      try {
        let body = '';
        for await (const chunk of request) { body += chunk; check(body.length <= 16384, 'BODY_SIZE'); }
        const data = JSON.parse(body);
        if (request.url === '/__worker_result') { response.writeHead(200); response.end(); accept(data); return; }
        check(['status','arm','arm-one','disarm-idle','arm-resumed','resume-one','resume-latest','resume-all'].includes(data.action), 'CONTROL_ACTION');
        if (data.action === 'arm') {
          check(sessions.size === 2 && paused.size === 0, 'ARM_COUNT');
          for (const id of sessions.keys()) await arm(id);
        }
        if (data.action === 'arm-one') {
          const idle = [...sessions].filter(([id, bp]) => !bp && !paused.has(id));
          check(idle.length === 2, 'ARM_TWO_IDLE'); await arm(idle[0][0]);
        }
        if (data.action === 'disarm-idle') {
          const idle = [...sessions].filter(([id, bp]) => bp && !paused.has(id));
          check(paused.size === 1 && idle.length === 1, 'DISARM_IDLE');
          await command('Debugger.removeBreakpoint', { breakpointId: idle[0][1] }, idle[0][0]);
          sessions.set(idle[0][0], null);
        }
        if (data.action === 'arm-resumed') {
          const idle = [...sessions].filter(([id, bp]) => !bp && !paused.has(id));
          check(idle.length === 1, 'ARM_IDLE'); await arm(idle[0][0]);
        }
        if (data.action === 'resume-one') { check(paused.size === 2, 'PAUSED_COUNT'); await resume(paused.keys().next().value); }
        if (data.action === 'resume-latest') { check(paused.size === 2, 'PAUSED_COUNT'); await resume([...paused.keys()].at(-1)); }
        if (data.action === 'resume-all') for (const id of [...paused.keys()]) await resume(id);
        response.writeHead(200, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify({ paused: paused.size, attached: attachedWorkers })); return;
      } catch { response.writeHead(400); response.end(); rejectOutcome(Error('CONTROL_FAILURE')); return; }
    }
    const url = new URL(request.url, origin), path = url.pathname, bytes = routes.get(path);
    if (request.method !== 'GET' || !bytes || (url.search && !(path === '/index.html' && url.search === '?nonce=' + nonce))) {
      response.writeHead(404); response.end(); return;
    }
    const type = path.endsWith('.html') ? 'text/html; charset=utf-8' : path.endsWith('.css') ? 'text/css; charset=utf-8' :
      path.endsWith('.json') ? 'application/json; charset=utf-8' : 'text/javascript; charset=utf-8';
    sendLocalText(response, bytes, type);
  });
  await new Promise((done, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', done); });
  origin = 'http://127.0.0.1:' + server.address().port;
  const userData = join(temp, 'chrome');
  browser = spawn(chrome, ['--headless','--no-first-run','--no-default-browser-check','--disable-background-networking',
    '--disable-component-update','--disable-sync','--disable-extensions','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--remote-debugging-address=127.0.0.1','--remote-debugging-port=0','--user-data-dir=' + userData,'about:blank'],
  { detached: true, stdio: ['ignore','ignore','pipe'] });
  let diagnostic = '';
  browser.stderr.on('data', chunk => { diagnostic = (diagnostic + chunk.toString()).slice(-4096); });
  browser.once('error', () => rejectOutcome(Error('BROWSER_SPAWN')));
  browser.once('exit', code => rejectOutcome(Error(/No usable sandbox|Failed to move to new namespace/i.test(diagnostic)
    ? 'BROWSER_SANDBOX_UNAVAILABLE' : 'BROWSER_EXIT_' + code)));
  let port;
  for (let i = 0; i < 100 && !port; i++) {
    check(browser.exitCode === null, 'BROWSER_EXIT');
    try { port = Number(readFileSync(join(userData, 'DevToolsActivePort'), 'utf8').split('\n')[0]); } catch {}
    if (!port) await new Promise(done => setTimeout(done, 100));
  }
  check(Number.isInteger(port) && port > 0, 'CDP_START');
  const pages = await fetch('http://127.0.0.1:' + port + '/json/list').then(response => response.json());
  const page = pages.find(item => item.type === 'page' && item.url === 'about:blank');
  check(page?.webSocketDebuggerUrl?.startsWith('ws://127.0.0.1:' + port + '/'), 'CDP_PAGE');
  socket = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((done, fail) => {
    const limit = setTimeout(() => fail(Error('CDP_OPEN')), 5000);
    socket.addEventListener('open', () => { clearTimeout(limit); done(); }, { once: true });
    socket.addEventListener('error', () => { clearTimeout(limit); fail(Error('CDP_SOCKET')); }, { once: true });
  });
  socket.addEventListener('message', event => {
    const packet = JSON.parse(String(event.data));
    if (packet.id) {
      const pending = commands.get(packet.id); if (!pending) return;
      commands.delete(packet.id);
      if (packet.error) pending.reject(Error('CDP_COMMAND')); else pending.resolve(packet.result);
      return;
    }
    if (packet.method === 'Target.attachedToTarget') {
      void (async () => {
        const { sessionId, targetInfo } = packet.params;
        check(targetInfo.type === 'worker' && targetInfo.url === origin + '/' + workerPath && attachedWorkers < 2, 'WORKER_TARGET');
        attachedWorkers++;
        await command('Debugger.enable', {}, sessionId);
        sessions.set(sessionId, null);
        await command('Runtime.runIfWaitingForDebugger', {}, sessionId);
      })().catch(() => rejectOutcome(Error('WORKER_ATTACH')));
    } else if (packet.method === 'Debugger.paused') {
      if (!sessions.get(packet.sessionId)) { rejectOutcome(Error('UNEXPECTED_PAUSE')); return; }
      paused.set(packet.sessionId, true); observedPauses++;
    }
  });
  await command('Page.enable');
  await command('Target.setAutoAttach', { autoAttach: true, waitForDebuggerOnStart: true, flatten: true });
  phase = 'BROWSER';
  await command('Page.navigate', { url: origin + '/index.html?nonce=' + nonce });
  timer = setTimeout(() => rejectOutcome(Error('BROWSER_TIMEOUT')), 90000);
  const report = await outcome;
  check(report.ok === true, 'FIXTURE_' + String(report.code ?? 'INVALID').replace(/[^A-Z_0-9]/g, '').slice(0, 64));
  check(attachedWorkers === 2 && observedPauses === 2 && paused.size === 0 &&
    report.graphHeld.busy === 1 && report.publicHeld.busy === 1 &&
    report.graphElapsedMs >= 1900 && report.publicElapsedMs >= 30000 &&
    report.graphLateSuppressed && report.publicLateSuppressed && report.reused, 'OBSERVATION');
  result = { sourceCommit: expected, probeId: probe, runId: process.env.GITHUB_RUN_ID, node: process.versions.node,
    imageVersion: process.env.ImageVersion, chrome: '158.0.8127.88', profileSHA256: sha(readFileSync(profilePath)),
    buildManifestSHA256: built.manifestSHA256, buildFiles: built.files, attachedWorkers, observedPauses, report,
    scope: 'Real production deadlines retain shared computation leases. Debugger pauses are test-only; no early CPU stop, worker exit acknowledgment, OS-wide or full HS claim.' };
} catch (error) {
  primary = phase + '_' + String(error.message).replace(/[^A-Z_0-9]/g, '').slice(0, 80);
} finally {
  clearTimeout(timer);
  socket?.close();
  if (browser?.pid) {
    try { process.kill(-browser.pid, 'SIGKILL'); cleanup.groupSignal = 'sent'; }
    catch (error) { cleanup.groupSignal = error.code === 'ESRCH' ? 'group-absent' : 'failed'; }
    if (browser.exitCode === null && browser.signalCode === null)
      await new Promise(done => { const limit = setTimeout(done, 2000); browser.once('exit', () => { clearTimeout(limit); done(); }); });
    cleanup.browserExitObserved = browser.exitCode !== null || browser.signalCode !== null;
  }
  if (server?.listening) {
    server.closeAllConnections();
    await new Promise(done => { const limit = setTimeout(done, 2000);
      server.close(() => { cleanup.serverClosed = true; clearTimeout(limit); done(); }); });
  }
  try {
    const actual = realpathSync(temp), parent = realpathSync(process.env.RUNNER_TEMP);
    check(dirname(actual) === parent && actual.startsWith(resolve(parent, tempPrefix)), 'TEMP_CONTAINMENT');
    rmSync(actual, { recursive: true, force: true }); cleanup.tempRemoved = true;
  } catch {}
}
console.log('BROWSER_WORKER_CLEANUP=' + JSON.stringify(cleanup));
check(!primary, primary);
check(cleanup.browserExitObserved && cleanup.groupSignal !== 'failed' && cleanup.serverClosed && cleanup.tempRemoved, 'CLEANUP_UNCONFIRMED');
console.log('BROWSER_WORKER_RESULT=' + JSON.stringify({ ...result, cleanup }));
