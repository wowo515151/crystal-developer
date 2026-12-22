import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';
import { sendLocalText } from './local-static-host.mjs';
import { evaluateAlnThermal } from '../packages/sdk/src/aln-nanocrystalline-thermal-native.mjs';
import { dispatchAlnThermalAgent } from '../packages/sdk/src/aln-nanocrystalline-thermal-agent.mjs';

const check = (condition, code) => { if (!condition) throw Error(code); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const profilePath = 'solver-pipeline/hosted-aln-nanocrystalline-thermal/profile.json';
const fixture = 'apps/web/owned-workbench/hosted-aln-nanocrystalline-thermal-fixture.mjs';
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
  const source = readFileSync('packages/applications/data/aln-duarte-2021.json','utf8');
  const native = [];
  for (const [grainSizeNm,porosity] of [[110,.09],[220,.01],[110,.01],[220,.09],[150,.04],[180,.02],[120,.05],[200,.03]]) {
    const request = { grainSizeNm, porosity, temperatureCondition:'room-temperature-as-reported' };
    const value = await evaluateAlnThermal(source,request);
    const command = { protocolVersion:1, requestId:'aln:thermal', method:'materials.alnNanocrystalline.thermal', arguments:[source,request] };
    const response = JSON.parse(await dispatchAlnThermalAgent(JSON.stringify(command)));
    check(response.ok && JSON.stringify(response.value) === JSON.stringify(value), 'AGENT_PARITY');
    check(!value.scientificAdmission && !value.experimentalValidation && value.uncertainty === 'unknown' &&
      value.strength === 'not-predicted' && value.insulation === 'not-predicted', 'SCOPE');
    const dense = 300 * (.86*grainSizeNm) / (1000+.86*grainSizeNm);
    check(Math.abs(value.denseWPerMK-dense) < 1e-12 &&
      Math.abs(value.porousWPerMK-dense*(1-4*porosity)) < 1e-12, 'GRAY_MODEL');
    if (grainSizeNm === 110 && porosity === .09) check(Math.round(value.porousWPerMK) === 17 &&
      value.sameStudyComparison.sameStudyMeasuredWPerMK === 13, 'EXAMPLE_110');
    else if (grainSizeNm === 220 && porosity === .01) check(Math.round(value.porousWPerMK) === 46 &&
      value.sameStudyComparison.sameStudyMeasuredWPerMK === 43, 'EXAMPLE_220');
    else check(value.sameStudyComparison === null, 'NO_INTERPOLATED_MEASUREMENT');
    native.push(sha(JSON.stringify(value)));
  }
  const abort = new AbortController(); abort.abort();
  const good = { grainSizeNm:110, porosity:.09, temperatureCondition:'room-temperature-as-reported' };
  for (const [text,request,signal] of [[source,{...good,grainSizeNm:109},undefined],
    [source,{...good,porosity:.1},undefined],[source,{...good,temperatureCondition:'other'},undefined],
    [source,{...good,grainSizeNm:NaN},undefined],[source+' ',good,undefined],[source,good,abort.signal]]) {
    let rejected = false; try { await evaluateAlnThermal(text,request,signal); } catch { rejected = true; }
    check(rejected, 'GUARD');
  }
  const temp = mkdtempSync(join(process.env.RUNNER_TEMP, 'aln-nanocrystalline-thermal-'));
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
      if (request.method === 'POST' && request.url === '/__aln_nanocrystalline_thermal_result') {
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
    check(report.ok === true && report.checks === 11 && report.rows.length === 8 && Array.isArray(report.rows), 'FIXTURE');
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
    check(dirname(actual) === parent && actual.startsWith(resolve(parent, 'aln-nanocrystalline-thermal-')), 'TEMP_CONTAINMENT');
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
  console.log('ALN_NANOCRYSTALLINE_THERMAL_PASSED ' + [result.sourceCommit, result.profileSHA256,
    result.buildManifestSHA256, result.checks, result.cases, result.buildFiles].join(','));
} catch {
  console.log('ALN_NANOCRYSTALLINE_THERMAL_PHASE_' + (phases.has(phase) ? phase : 'IDENTITY') + '_FAILED');
  process.exitCode = 1;
}
