import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';
import { sendLocalText } from './local-static-host.mjs';
import { screenSiliconAM0Finite } from '../packages/sdk/src/silicon-am0-finite-screen.mjs';
import { dispatchSiliconAM0FiniteAgent } from '../packages/sdk/src/silicon-am0-finite-screen-agent.mjs';
const check = (condition, code) => { if (!condition) throw Error(code); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const profilePath = 'solver-pipeline/hosted-silicon-am0-finite/profile.json';
const fixture = 'apps/web/owned-workbench/hosted-silicon-am0-finite-fixture.mjs';
const abstentions = new Set(['DIODE_APPROXIMATION_OUTSIDE_DOMAIN','INTERPOLATION_UNAVAILABLE',
  'NONPOSITIVE_INCIDENT_POWER','NONPOSITIVE_RADIATIVE_CURRENT','NUMERICAL_WORK_LIMIT',
  'QUADRATURE_AXIS_RESOLUTION','QUADRATURE_NOT_CONVERGED','RADIATIVE_FRACTION_UNDERFLOW',
  'REFERENCE_COVERAGE_UNAVAILABLE','SPECTRAL_CONTEXT_MISMATCH','SPECTRAL_CONTEXT_UNKNOWN',
  'ORIENTATION_UNKNOWN','TEMPERATURE_UNKNOWN','COLLECTION_UNKNOWN','SUB_GAP_POLICY_UNKNOWN',
  'OUTSIDE_COVERAGE','AXIS_RESOLUTION','INTERPOLATION_GAP','MISSING_SAMPLE']);
const phases = new Set(['IDENTITY','SOURCE','NATIVE','NATIVE_SCOPE','NATIVE_GUARD','BUILD','HOST','BROWSER','FIXTURE','PARITY','CLEANUP',
  ...Array.from(abstentions, reason => 'NATIVE_UNKNOWN_' + reason)]);
let phase = 'IDENTITY';
function equivalent(a, b) {
  if (typeof a === 'number' && typeof b === 'number') return Math.abs(a-b) <= 1e-10 * Math.max(Math.abs(a), Math.abs(b), 1e-300);
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const keys = Object.keys(a);
    return Array.isArray(a) === Array.isArray(b) && keys.length === Object.keys(b).length &&
      keys.every(key => Object.hasOwn(b, key) && equivalent(a[key], b[key]));
  }
  return a === b;
}
async function main() {
  const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
  check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
    /^[a-f0-9]{40}$/.test(expected) && process.env.GITHUB_SHA === expected &&
    /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/.test(probe) &&
    process.env.GITHUB_RUN_ATTEMPT === '1' && process.versions.node === '24.22.3' &&
    process.env.ImageVersion === '20261129.29.1', 'HOSTED_IDENTITY');
  const chrome = '/opt/google/chrome/google-chrome';
  check(execFileSync(chrome, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim() ===
    'Google Chrome 158.0.8127.88', 'CHROME_IDENTITY');
  phase = 'SOURCE';
  const profile = JSON.parse(readFileSync(profilePath, 'utf8'));
  const pins = new Set([...profile.files, ...profile.assets].map(file => file.path));
  for (const file of [...profile.files, ...profile.assets]) check(sha(readFileSync(file.path)) === file.sha256, 'SOURCE_PIN');
  const manifest = JSON.parse(readFileSync('scripts/owned-workbench-manifest.json', 'utf8'));
  check([...manifest.modules, ...manifest.assets, ...manifest.notices, manifest.entry, manifest.html, manifest.style]
    .every(item => pins.has(item.path)) && pins.has(fixture), 'BUILD_INPUT_CLOSURE');
  phase = 'NATIVE';
  const alpha = new Uint8Array(readFileSync('solar-reference/schinke-2015-silicon-alpha-table-i.json'));
  const solar = readFileSync('solar-reference/lasp-am0-v2.bundle.json', 'utf8'), native = [];
  for (const thicknessM of [0.0001, 0.0002]) {
    const value = await screenSiliconAM0Finite(alpha, solar, { thicknessM });
    phase = 'NATIVE_SCOPE';
    if (value.result.status === 'unknown' && abstentions.has(value.result.reason)) {
      phase = 'NATIVE_UNKNOWN_' + value.result.reason;
      throw Error('SCREEN_ABSTAINED');
    }
    check(value.result.status === 'calculated-finite-band' && value.result.scenario.thicknessM === thicknessM &&
      value.result.efficiencyFraction > 0 && value.result.efficiencyFraction < 1 &&
      value.result.coverage.absorptionSolar === 'full' && value.result.coverage.absorptionThermal === 'full' &&
      value.result.thermalTruncation.infiniteBandEquivalent === false && value.scientificAdmission === false &&
      value.experimentalValidation === false && value.fullSpectrumEfficiency === false, 'SCOPE');
    const response = JSON.parse(await dispatchSiliconAM0FiniteAgent(JSON.stringify({ protocolVersion: 1,
      requestId: 'silicon:screen', method: 'solar.silicon.am0-finite-screen', arguments: [{ thicknessM }] }), alpha, solar));
    check(response.ok && equivalent(response.value, value), 'AGENT_PARITY');
    native.push(value);
  }
  check(native[1].result.efficiencyFraction > native[0].result.efficiencyFraction, 'THICKNESS');
  phase = 'NATIVE_GUARD';
  const abort = new AbortController(); abort.abort();
  const modified = new Uint8Array(alpha); modified[0] ^= 1;
  for (const [a, s, request, signal] of [[modified,solar,{thicknessM:0.0001}], [alpha,solar+' ',{thicknessM:0.0001}],
    [alpha,solar,{thicknessM:0}], [alpha,solar,{thicknessM:NaN}], [alpha,solar,{thicknessM:0.0001,extra:true}],
    [alpha,solar,{thicknessM:0.0001},abort.signal]]) {
    let rejected = false; try { await screenSiliconAM0Finite(a,s,request,signal); } catch { rejected = true; }
    check(rejected, 'NATIVE_GUARD');
  }
  const bad = JSON.parse(await dispatchSiliconAM0FiniteAgent(JSON.stringify({ protocolVersion: 1,
    requestId: 'bad', method: 'other', arguments: [{thicknessM:0.0001}] }), alpha, solar));
  check(!bad.ok, 'AGENT_GUARD');
  const temp = mkdtempSync(join(process.env.RUNNER_TEMP, 'silicon-am0-finite-'));
  let server, browser, timer, result;
  const cleanup = { browserExitObserved: false, groupSignal: null, serverClosed: false, tempRemoved: false };
  try {
    phase = 'BUILD';
    const built = buildOwnedWorkbench(join(temp, 'build'));
    const buildBytes = readFileSync(join(built.output, 'workbench-build.json'));
    check(sha(buildBytes) === built.manifestSHA256, 'BUILD_PIN');
    const routes = new Map();
    for (const item of JSON.parse(buildBytes).files) {
      check(/^[A-Za-z0-9_./-]+$/.test(item.path) && item.path.split('/').every(p => p && p !== '.' && p !== '..'), 'OUTPUT_PATH');
      const bytes = readFileSync(join(built.output, item.path));
      check(bytes.length === item.bytes && sha(bytes) === item.sha256, 'OUTPUT_PIN');
      routes.set('/' + item.path, bytes);
    }
    routes.set('/' + fixture, readFileSync(fixture));
    const html = routes.get('/index.html').toString('utf8');
    check(html.split('</body>').length === 2, 'HTML_BINDING');
    routes.set('/index.html', Buffer.from(html.replace('</body>', '<script type="module" src="/' + fixture + '"></script>\n</body>')));
    const nonce = randomBytes(24).toString('hex');
    let accept, reject, origin;
    const outcome = new Promise((yes, no) => { accept = yes; reject = no; });
    phase = 'HOST';
    server = createServer(async (request, response) => {
      if (request.headers.host !== new URL(origin).host) { response.writeHead(400); response.end(); return; }
      if (request.method === 'POST' && request.url === '/__silicon_am0_finite_result') {
        if (request.headers.origin !== origin || request.headers['x-fixture-nonce'] !== nonce) {
          response.writeHead(403); response.end(); return;
        }
        try {
          let body = '';
          for await (const chunk of request) { body += chunk; check(body.length <= 65536, 'BODY_SIZE'); }
          const report = JSON.parse(body); response.writeHead(200); response.end(); accept(report);
        } catch { response.writeHead(400); response.end(); reject(Error('REPORT_PARSE')); }
        return;
      }
      const url = new URL(request.url, origin), bytes = routes.get(url.pathname);
      if (request.method !== 'GET' || !bytes || (url.search && !(url.pathname === '/index.html' && url.search === '?nonce=' + nonce))) {
        response.writeHead(404); response.end(); return;
      }
      const type = url.pathname.endsWith('.html') ? 'text/html; charset=utf-8' : url.pathname.endsWith('.css') ? 'text/css; charset=utf-8' :
        url.pathname.endsWith('.json') ? 'application/json; charset=utf-8' : /\.(mjs|js)$/.test(url.pathname) ? 'text/javascript; charset=utf-8' : 'application/octet-stream';
      sendLocalText(response, bytes, type);
    });
    await new Promise((yes, no) => { server.once('error', no); server.listen(0, '127.0.0.1', yes); });
    origin = 'http://127.0.0.1:' + server.address().port;
    phase = 'BROWSER';
    browser = spawn(chrome, ['--headless','--no-first-run','--no-default-browser-check','--disable-background-networking',
      '--disable-component-update','--disable-sync','--disable-extensions',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--user-data-dir=' + join(temp, 'chrome'), origin + '/index.html?nonce=' + nonce],
      { detached: true, stdio: ['ignore','ignore','pipe'] });
    browser.stderr.resume();
    browser.once('error', () => reject(Error('BROWSER_SPAWN')));
    browser.once('exit', () => reject(Error('BROWSER_EXIT')));
    timer = setTimeout(() => reject(Error('BROWSER_TIMEOUT')), 90000);
    phase = 'FIXTURE';
    const report = await outcome;
    check(report.ok === true && report.checks >= 7 && report.staleSuppressed && report.cancelled && Array.isArray(report.rows), 'FIXTURE');
    phase = 'PARITY';
    check(equivalent(report.rows, native), 'BROWSER_NATIVE_PARITY');
    result = { sourceCommit: expected, profileSHA256: sha(readFileSync(profilePath)), buildManifestSHA256: built.manifestSHA256,
      checks: report.checks, cases: native.length, buildFiles: built.files };
  } finally {
    clearTimeout(timer);
    if (browser?.pid) {
      try { process.kill(-browser.pid, 'SIGKILL'); cleanup.groupSignal = 'sent'; }
      catch (error) { cleanup.groupSignal = error.code === 'ESRCH' ? 'group-absent' : 'failed'; }
      if (browser.exitCode === null && browser.signalCode === null) await new Promise(done => {
        const limit = setTimeout(done, 2000); browser.once('exit', () => { clearTimeout(limit); done(); });
      });
      cleanup.browserExitObserved = browser.exitCode !== null || browser.signalCode !== null;
    }
    if (server?.listening) {
      server.closeAllConnections();
      await new Promise(done => { const limit = setTimeout(done, 2000); server.close(() => { cleanup.serverClosed = true; clearTimeout(limit); done(); }); });
    }
    const actual = realpathSync(temp), parent = realpathSync(process.env.RUNNER_TEMP);
    check(dirname(actual) === parent && actual.startsWith(resolve(parent, 'silicon-am0-finite-')), 'TEMP_CONTAINMENT');
    rmSync(actual, { recursive: true, force: true }); cleanup.tempRemoved = true;
    if (result) phase = 'CLEANUP';
    check(cleanup.browserExitObserved && cleanup.groupSignal !== 'failed' && cleanup.serverClosed && cleanup.tempRemoved, 'CLEANUP');
  }
  return result;
}
try {
  const result = await main();
  check(/^[a-f0-9]{40}$/.test(result.sourceCommit) && /^[a-f0-9]{64}$/.test(result.profileSHA256) &&
    /^[a-f0-9]{64}$/.test(result.buildManifestSHA256), 'OUTPUT');
  console.log('SILICON_AM0_FINITE_PASSED ' + [result.sourceCommit, result.profileSHA256,
    result.buildManifestSHA256, result.checks, result.cases, result.buildFiles].join(','));
} catch {
  console.log('SILICON_AM0_FINITE_PHASE_' + (phases.has(phase) ? phase : 'IDENTITY') + '_FAILED');
  process.exitCode = 1;
}
