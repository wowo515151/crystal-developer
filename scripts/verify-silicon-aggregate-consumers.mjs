import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';
import { sendLocalText } from './local-static-host.mjs';
import { estimateNativeSiliconAggregate } from '../packages/sdk/src/silicon-aggregate.mjs';
import { dispatchSiliconAggregateAgent } from '../packages/sdk/src/silicon-aggregate-agent.mjs';
import { estimateSiliconAggregate } from '../packages/chains/src/silicon-aggregate-elasticity.ts';
const check = (condition, code) => { if (!condition) throw Error(code); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const profilePath = 'solver-pipeline/hosted-silicon-aggregate/profile.json';
const fixture = 'apps/web/owned-workbench/hosted-silicon-aggregate-fixture.mjs';
const phases = new Set(['IDENTITY','SOURCE','NATIVE','NATIVE_REFERENCE','NATIVE_AGENT','NATIVE_GUARD','BUILD','HOST','BROWSER','FIXTURE','PARITY','CLEANUP']);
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
  const native = [];
  for (const averaging of ['voigt','reuss','hill']) {
    phase = 'NATIVE_REFERENCE';
    const value = await estimateNativeSiliconAggregate({ averaging });
    const { bulk, voigt, reuss, hill } = value.estimatesGPa;
    // NISTIR 6944 equations 20–22 and Ledbetter–Reed 1973 equation 5.5.
    const close = (a,b) => Math.abs(a-b) <= 1e-11 * Math.max(1,Math.abs(b));
    check(value.kind === 'source-bound-silicon-aggregate-estimate' && value.temperatureK === null &&
      value.specimenIdentity === 'unknown' && !value.scientificAdmission && !value.experimentalValidation &&
      close(bulk, 98.13333333333333) && close(voigt, 68.12) &&
      close(reuss, 5 / (4 / 101.8 + 3 / 79.6)) && close(hill, (voigt + reuss) / 2), 'AGGREGATE_FORMULAS');
    const g = {voigt,reuss,hill}[averaging];
    check(value.derived.values.youngModulus.status === 'known' &&
      close(value.derived.values.youngModulus.value / 1e9, 9 * bulk * g / (3 * bulk + g)) &&
      value.derived.values.youngModulus.context.thermodynamic.kind === 'temperature-unspecified', 'ISOTROPIC_SERVICE');
    phase = 'NATIVE_AGENT';
    const command = { protocolVersion: 1, requestId: 'silicon:aggregate',
      method: 'materials.siliconCubic.estimateAggregate', arguments: [{ averaging }] };
    const response = JSON.parse(await dispatchSiliconAggregateAgent(JSON.stringify(command)));
    check(response.ok && response.requestId === command.requestId && JSON.stringify(response.value) === JSON.stringify(value), 'AGENT_PARITY');
    native.push(value);
  }
  phase = 'NATIVE_GUARD';
  const abort = new AbortController(); abort.abort();
  for (const [request, signal] of [[{averaging:'isotropic'},undefined],[{averaging:'hill',extra:true},undefined],
    [{averaging:'hill'},abort.signal]]) {
    let rejected = false; try { await estimateNativeSiliconAggregate(request, signal); } catch { rejected = true; }
    check(rejected, 'NATIVE_GUARD');
  }
  let tamper = false;
  try { await estimateSiliconAggregate('{}', {averaging:'hill'}); } catch { tamper = true; }
  check(tamper, 'SOURCE_GUARD');
  const bad = JSON.parse(await dispatchSiliconAggregateAgent(JSON.stringify({ protocolVersion: 1, requestId: 'bad',
    method: 'other', arguments: [{averaging:'hill'}] })));
  check(!bad.ok, 'AGENT_GUARD');

  const temp = mkdtempSync(join(process.env.RUNNER_TEMP, 'silicon-aggregate-'));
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
      if (request.method === 'POST' && request.url === '/__silicon_aggregate_result') {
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
    check(report.ok === true && report.checks >= 5 && report.staleSuppressed && report.cancelled && Array.isArray(report.rows), 'FIXTURE');
    phase = 'PARITY';
    check(JSON.stringify(report.rows) === JSON.stringify(native), 'BROWSER_NATIVE_PARITY');
    result = { sourceCommit: expected, profileSHA256: sha(readFileSync(profilePath)), buildManifestSHA256: built.manifestSHA256,
      checks: report.checks, averages: native.length, buildFiles: built.files };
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
    check(dirname(actual) === parent && actual.startsWith(resolve(parent, 'silicon-aggregate-')), 'TEMP_CONTAINMENT');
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
  console.log('SILICON_AGGREGATE_CONSUMERS_PASSED ' + [result.sourceCommit, result.profileSHA256,
    result.buildManifestSHA256, result.checks, result.averages, result.buildFiles].join(','));
} catch {
  console.log('SILICON_AGGREGATE_CONSUMERS_PHASE_' + (phases.has(phase) ? phase : 'IDENTITY') + '_FAILED');
  process.exitCode = 1;
}
