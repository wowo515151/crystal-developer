import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';
import { sendLocalText } from './local-static-host.mjs';
import { assessSapphireOpticalWindows } from '../packages/sdk/src/sapphire-optical-window-screen-native.mjs';
import { dispatchSapphireOpticalScreenAgent } from '../packages/sdk/src/sapphire-optical-window-screen-agent.mjs';

const check = (condition, code) => { if (!condition) throw Error(code); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const profilePath = 'solver-pipeline/hosted-sapphire-optical-window-screen/profile.json';
const fixture = 'apps/web/owned-workbench/hosted-sapphire-optical-window-screen-fixture.mjs';
const phases = new Set(['IDENTITY','SOURCE','NATIVE','BUILD','HOST','BROWSER','FIXTURE','FIXTURE_BOOT','FIXTURE_CASES','FIXTURE_BOUNDS','FIXTURE_CANCEL','FIXTURE_CHANGE','PARITY','CLEANUP']);
let phase = 'IDENTITY';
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
  const source = readFileSync('packages/applications/data/sapphire-malitson-dodge.json','utf8');
  const native = [];
  const cases = [
    {wavelengthsNm:[405,589.3,1064], windows:{ordinary:{min:1.75,max:1.80},extraordinary:{min:1.74,max:1.79},birefringence:{min:.007,max:.010}}, status:'pass'},
    {wavelengthsNm:[200,5000], windows:{ordinary:{min:0,max:10},extraordinary:{min:0,max:10},birefringence:{min:0,max:10}}, status:'pass'},
    {wavelengthsNm:[589.3], windows:{ordinary:{min:1,max:1.1},extraordinary:{min:0,max:10},birefringence:{min:0,max:10}}, status:'fail'},
    {wavelengthsNm:[532,800], windows:{ordinary:{min:0,max:10},extraordinary:{min:0,max:10},birefringence:{min:.1,max:.2}}, status:'fail'}];
  for (const {wavelengthsNm,windows,status} of cases) {
    const request = {schemaVersion:1,temperatureC:20,wavelengthsNm,windows,uncertaintyPolicy:'nominal-only'};
    const value = await assessSapphireOpticalWindows(source,request);
    const command = {protocolVersion:1,requestId:'sapphire:screen',method:'materials.sapphire.opticalScreen',arguments:[source,request]};
    const response = JSON.parse(await dispatchSapphireOpticalScreenAgent(JSON.stringify(command)));
    check(response.ok && JSON.stringify(response.value) === JSON.stringify(value),'AGENT_PARITY');
    check(value.status === status && !value.scientificAdmission && !value.deviceQualification &&
      value.extinction === 'not-evaluated' && value.damageThreshold === 'not-evaluated' && value.uncertainty === 'unknown', 'SCOPE');
    check(value.samples.length === wavelengthsNm.length && value.samples.every((row,i) => row.wavelengthNm === wavelengthsNm[i] &&
      ['ordinary','extraordinary','birefringence'].every(k => row[k].status === (row[k].value >= windows[k].min && row[k].value <= windows[k].max ? 'pass':'fail'))), 'WINDOWS');
    native.push(sha(JSON.stringify(value)));
  }
  const abort = new AbortController(); abort.abort();
  const good = {schemaVersion:1,temperatureC:20,wavelengthsNm:[589.3],windows:cases[0].windows,uncertaintyPolicy:'nominal-only'};
  for (const [text,request,signal] of [[source,{...good,temperatureC:21},undefined],[source,{...good,wavelengthsNm:[199]},undefined],
    [source,{...good,wavelengthsNm:[589,589]},undefined],[source,{...good,windows:{...good.windows,ordinary:{min:2,max:1}}},undefined],
    [source,{...good,uncertaintyPolicy:'require-bounds'},undefined],[source+' ',good,undefined],[source,good,abort.signal]]) {
    let rejected = false; try { await assessSapphireOpticalWindows(text,request,signal); } catch { rejected = true; }
    check(rejected,'GUARD');
  }
  const temp = mkdtempSync(join(process.env.RUNNER_TEMP, 'sapphire-optical-window-screen-'));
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
      if (request.method === 'POST' && request.url === '/__sapphire_optical_window_screen_result') {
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
    if (report.ok !== true && ['BOOT','CASES','BOUNDS','CANCEL','CHANGE'].includes(report.phase)) phase = 'FIXTURE_' + report.phase;
    check(report.ok === true && report.checks === 7 && report.rows.length === 4 && Array.isArray(report.rows), 'FIXTURE');
    phase = 'PARITY';
    check(JSON.stringify(report.rows) === JSON.stringify(native), 'BROWSER_NATIVE_PARITY');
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
    check(dirname(actual) === parent && actual.startsWith(resolve(parent, 'sapphire-optical-window-screen-')), 'TEMP_CONTAINMENT');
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
  console.log('SAPPHIRE_OPTICAL_WINDOW_SCREEN_PASSED ' + [result.sourceCommit, result.profileSHA256,
    result.buildManifestSHA256, result.checks, result.cases, result.buildFiles].join(','));
} catch {
  console.log('SAPPHIRE_OPTICAL_WINDOW_SCREEN_PHASE_' + (phases.has(phase) ? phase : 'IDENTITY') + '_FAILED');
  process.exitCode = 1;
}
