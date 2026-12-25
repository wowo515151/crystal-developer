import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';

const check = (condition, code) => { if (!condition) throw Error(code); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const profilePath = 'solver-pipeline/hosted-owned-workbench-performance/profile.json';
const fixture = 'apps/web/owned-workbench/hosted-workbench-performance-fixture.mjs';
const profileBytes = readFileSync(profilePath), profile = JSON.parse(profileBytes);
const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
const output = (name, values) => {
  const text = values.join(','); check(/^[0-9,]{1,220}$/.test(text), 'METRIC_OUTPUT');
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, name + '=' + text + '\n');
};
const category = path => path.startsWith('packages/models/') ? 'model' :
  path.startsWith('dataviewer/') ? 'viewer' : /^(packages\/(compiler|runner|runtime)\/|apps\/web\/src\/.*(?:editor|compiler|worker))/i.test(path) ? 'editorCompilerVm' :
  /^(data-packs\/|packages\/(data|candidates)\/)/.test(path) ? 'data' : 'shell';
const fixtureCodes = new Set(['FIXTURE','PLANE_SELECTION','PLANE_HEAP','PLANE_IDENTITY','PLANE_ORIGIN',
  'PLANE_RESOURCE_SIZE','PLANE_RECORDS','PLANE_SAVED_SELECTION','PLANE_SAVED_RESULT','PLANE_FIRST_SAVE',
  'PLANE_WARM_PREIMAGE','PLANE_REOPEN_MISMATCH','PLANE_SAVED_BUTTON','PLANE_REPEAT_MISMATCH',
  'PASS_MODE','PROJECT_HEAP','PROJECT_PREIMAGE','PROJECT_STATUS',
  'WAIT_PLANE_LOAD','WAIT_PLANE_APPLICABILITY','WAIT_PLANE_RESULT','WAIT_PROJECT_READY',
  'WAIT_PLANE_SAVE','WAIT_PLANE_READ','WAIT_PLANE_SELECT_SAVED',
  'RESOURCE_COUNT','RESOURCE_ORIGIN','RESOURCE_SIZE','POST']);
const codes = new Set(['IDENTITY','BROWSER_VERSION','SOURCE_PIN','BUILD_PIN','REPORT','REPORT_ORDER','BROWSER_SPAWN',
  'BROWSER_TIMEOUT','BROWSER_SANDBOX_UNAVAILABLE','CLEANUP','ORBITAL_ROUTE_RESPONSE','ORBITAL_ROUTE_PIN',
  'ORBITAL_ROUTE_TAMPER','ORBITAL_ROUTE_PREFIX', ...[...fixtureCodes].map(code => 'FIXTURE_' + code)]);
let phase = 'PREFLIGHT', code = 'UNCLASSIFIED', browser, server, timer, temp, result;
const cleanup = { browser: false, server: false, temp: false };
try {
  check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
    /^[0-9a-f]{40}$/.test(expected) && process.env.GITHUB_SHA === expected &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(probe) &&
    process.env.GITHUB_RUN_ATTEMPT === '1' && process.versions.node === '24.22.3' &&
    process.env.ImageVersion === '20261129.29.1' && profile.version === 1, 'IDENTITY');
  const chrome = '/opt/google/chrome/google-chrome';
  check(execFileSync(chrome, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim() === 'Google Chrome 158.0.8127.88', 'BROWSER_VERSION');
  for (const item of [...profile.files, ...profile.assets]) check(sha(readFileSync(item.path)) === item.sha256, 'SOURCE_PIN');
  temp = mkdtempSync(join(process.env.RUNNER_TEMP, 'owned-performance-'));
  phase = 'BUILD';
  const built = buildOwnedWorkbench(join(temp, 'build'));
  const manifestBytes = readFileSync(join(built.output, 'workbench-build.json'));
  check(sha(manifestBytes) === built.manifestSHA256, 'BUILD_PIN');
  const manifest = JSON.parse(manifestBytes), routes = new Map();
  const inventory = { shell: 0, editorCompilerVm: 0, data: 0, model: 0, viewer: 0 };
  for (const item of manifest.files) {
    check(/^[A-Za-z0-9_./-]+$/.test(item.path) && item.path.split('/').every(p => p && p !== '.' && p !== '..'), 'BUILD_PIN');
    const body = readFileSync(join(built.output, item.path));
    check(body.length === item.bytes && sha(body) === item.sha256, 'BUILD_PIN');
    routes.set('/' + item.path, body); inventory[category(item.path)] += body.length;
  }
  routes.set('/__performance_probe.mjs', readFileSync(fixture));
  const nonce = randomBytes(24).toString('hex'), reports = [];
  let origin, accept, reject;
  const outcome = new Promise((resolve, fail) => { accept = resolve; reject = fail; });
  void outcome.catch(() => {});
  const fields = ['readyMs','actionMs','heapBefore','heapAfter','transfer','encoded','decoded','resources','zero'];
  const policy = "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
  const send = (response, body, type, cache) => {
    response.writeHead(200, { 'Content-Type': type, 'Cache-Control': cache, 'Content-Security-Policy': policy, 'X-Content-Type-Options': 'nosniff' });
    response.end(body);
  };
  server = createServer(async (request, response) => {
    if (request.headers.host !== new URL(origin).host) { response.writeHead(400); response.end(); return; }
    if (request.method === 'POST' && request.url === '/__workbench_performance_result') {
      if (request.headers.origin !== origin || request.headers['x-fixture-nonce'] !== nonce) { response.writeHead(403); response.end(); return; }
      try {
        let body = ''; for await (const chunk of request) { body += chunk; check(body.length <= 8192, 'REPORT'); }
        const report = JSON.parse(body);
        if (report.ok === false) {
          check(report.pass === ['cold','warm'][reports.length] && fixtureCodes.has(report.code), 'REPORT');
          response.writeHead(200); response.end('ok');
          reject(Error('FIXTURE_' + report.code));
          return;
        }
        check(report.ok === true && report.pass === ['cold','warm'][reports.length] &&
          fields.every(k => Number.isSafeInteger(report[k]) && report[k] >= 0) && report.heapBefore > 0 &&
          report.heapAfter > 0 && report.resources > 20 && report.resources <= 1000 && report.zero <= report.resources, 'REPORT');
        const plane = report.plane;
        check(plane && ['elapsedMs','heapBefore','heapAfter','transfer','encoded','decoded','resources']
          .every(key => Number.isSafeInteger(plane[key]) && plane[key] >= 0) && plane.heapBefore > 0 && plane.heapAfter > 0 &&
          plane.structureId === 'jarvis:v11:f9e0a3309f0000d5de1ec9e49c93963109ea45e63f451103f8f6595d2eabf7f5:JVASP-116:structure' &&
          JSON.stringify(plane.millerIndices) === '[1,0,0]' && /^[a-f0-9]{64}$/.test(plane.bindingSHA256) &&
          /^[a-f0-9]{64}$/.test(plane.structureSHA256) && /^[a-f0-9]{64}$/.test(plane.resultSHA256) &&
          Number.isFinite(plane.dSpacingAngstrom) && plane.dSpacingAngstrom > 0, 'PLANE_REPORT');
        if (reports.length === 0) {
          check(report.firstPlane && report.firstPlane.structureId === plane.structureId &&
            report.firstPlane.bindingSHA256 === plane.bindingSHA256 &&
            report.firstPlane.structureSHA256 === plane.structureSHA256 &&
            report.firstPlane.dSpacingAngstrom === plane.dSpacingAngstrom &&
            report.firstPlane.resultSHA256 === plane.resultSHA256, 'PLANE_FIRST_REPORT');
        } else {
          const first = report.firstPlane;
          check(first && first.structureId === plane.structureId && JSON.stringify(first.millerIndices) === JSON.stringify(plane.millerIndices) &&
            first.bindingSHA256 === plane.bindingSHA256 && first.structureSHA256 === plane.structureSHA256 &&
            first.dSpacingAngstrom === plane.dSpacingAngstrom && first.resultSHA256 === plane.resultSHA256 &&
            /^[a-f0-9]{64}$/.test(first.recordSHA256), 'PLANE_REPEAT_REPORT');
        }
        reports.push({ ...Object.fromEntries(fields.map(k => [k, report[k]])), plane, firstPlane: report.firstPlane });
        response.writeHead(200); response.end('ok');
        if (reports.length === 2) accept();
      } catch { response.writeHead(400); response.end(); reject(Error('REPORT')); }
      return;
    }
    const url = new URL(request.url, origin);
    const approvedModuleQuery = url.pathname === '/dataviewer/orbitals/library.mjs' &&
      url.search === '?cafes-fixed-native-v1';
    if (request.method === 'GET' && url.pathname === '/index.html' &&
      [ '?nonce=' + nonce + '&pass=cold', '?nonce=' + nonce + '&pass=warm' ].includes(url.search)) {
      const html = routes.get('/index.html').toString('utf8');
      check(html.split('</body>').length === 2, 'BUILD_PIN');
      send(response, html.replace('</body>', '<script type="module" src="/__performance_probe.mjs"></script>\n</body>'), 'text/html; charset=utf-8', 'no-store');
      return;
    }
    const body = routes.get(url.pathname);
    if (request.method !== 'GET' || !body || (url.search && !approvedModuleQuery)) { response.writeHead(404); response.end(); return; }
    const type = /\.(mjs|js)$/.test(url.pathname) ? 'text/javascript; charset=utf-8' : url.pathname.endsWith('.css') ? 'text/css; charset=utf-8' :
      url.pathname.endsWith('.json') ? 'application/json; charset=utf-8' : 'application/octet-stream';
    if (approvedModuleQuery) {
      const pinned = profile.files.find(item => item.path === 'dataviewer/orbitals/library.mjs');
      check(type === 'text/javascript; charset=utf-8' && pinned && sha(body) === pinned.sha256, 'ORBITAL_ROUTE_PIN');
    }
    send(response, body, type, url.pathname === '/__performance_probe.mjs' ? 'no-store' : 'public, max-age=3600');
  });
  await new Promise((resolve, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', resolve); });
  origin = 'http://127.0.0.1:' + server.address().port; phase = 'ROUTE';
  const goodModule = await fetch(origin + '/dataviewer/orbitals/library.mjs?cafes-fixed-native-v1');
  check(goodModule.status === 200 && goodModule.headers.get('content-type') === 'text/javascript; charset=utf-8', 'ORBITAL_ROUTE_RESPONSE');
  const goodBytes = Buffer.from(await goodModule.arrayBuffer());
  const modulePin = profile.files.find(item => item.path === 'dataviewer/orbitals/library.mjs');
  check(modulePin && sha(goodBytes) === modulePin.sha256, 'ORBITAL_ROUTE_PIN');
  const tamperedModule = await fetch(origin + '/dataviewer/orbitals/library.mjs?cafes-fixed-native-v2');
  check(tamperedModule.status === 404, 'ORBITAL_ROUTE_TAMPER');
  const prefixedModule = await fetch(origin + '/crystal-developer/dataviewer/orbitals/library.mjs?cafes-fixed-native-v1');
  check(prefixedModule.status === 404, 'ORBITAL_ROUTE_PREFIX');
  phase = 'BROWSER';
  browser = spawn(chrome, ['--headless','--no-first-run','--no-default-browser-check','--disable-background-networking',
    '--disable-component-update','--disable-sync','--disable-extensions','--enable-precise-memory-info',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--user-data-dir=' + join(temp, 'chrome'),
    origin + '/index.html?nonce=' + nonce + '&pass=cold'], { detached: true, stdio: ['ignore','ignore','pipe'] });
  let diagnostic = '';
  browser.stderr.on('data', chunk => { diagnostic = (diagnostic + chunk.toString()).slice(-4096); });
  browser.once('error', () => reject(Error('BROWSER_SPAWN')));
  browser.once('exit', () => reject(Error(/No usable sandbox|Failed to move to new namespace/i.test(diagnostic) ? 'BROWSER_SANDBOX_UNAVAILABLE' : 'REPORT')));
  timer = setTimeout(() => reject(Error('BROWSER_TIMEOUT')), 90000);
  await outcome;
  output('cold', fields.map(k => reports[0][k])); output('warm', fields.map(k => reports[1][k]));
  output('plane_first', [reports[0].plane.elapsedMs, reports[0].plane.heapBefore, reports[0].plane.heapAfter,
    reports[0].plane.transfer, reports[0].plane.encoded, reports[0].plane.decoded, reports[0].plane.resources]);
  output('plane_repeat', [reports[1].plane.elapsedMs, reports[1].plane.heapBefore, reports[1].plane.heapAfter,
    reports[1].plane.transfer, reports[1].plane.encoded, reports[1].plane.decoded, reports[1].plane.resources]);
  output('inventory', Object.values(inventory));
  result = { sourceCommit: expected, profileSHA256: sha(profileBytes), buildManifestSHA256: built.manifestSHA256,
    buildFiles: built.files, inventory, cold: reports[0], warm: reports[1],
    scope: 'Owned emitted workbench on loopback; cold project creation and warm same-context reopen. Each report includes one explicit retained JVASP-116 [1,0,0] plane operation. The first saved result is reopened and the repeated run must match its source binding, result digest and spacing. Plane operation elapsed time, Chrome JS heap and operation-window ResourceTiming are separate from project readiness. No Pages, physical device or total process measurement.' };
} catch (error) {
  if (codes.has(error?.message)) code = error.message;
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'phase=' + phase + '\ncode=' + code + '\n');
  throw Error('WORKBENCH_PERFORMANCE_FAILED');
} finally {
  clearTimeout(timer);
  if (browser?.pid) {
    try { process.kill(-browser.pid, 'SIGKILL'); } catch (error) { if (error.code !== 'ESRCH') throw error; }
    if (browser.exitCode === null && browser.signalCode === null)
      await new Promise(resolve => { const limit = setTimeout(resolve, 2000); browser.once('exit', () => { clearTimeout(limit); resolve(); }); });
    cleanup.browser = browser.exitCode !== null || browser.signalCode !== null;
  }
  if (server?.listening) {
    server.closeAllConnections();
    await new Promise(resolve => { const limit = setTimeout(resolve, 2000); server.close(() => { cleanup.server = true; clearTimeout(limit); resolve(); }); });
  }
  if (temp) {
    const actual = realpathSync(temp), parent = realpathSync(process.env.RUNNER_TEMP);
    check(dirname(actual) === parent && actual.startsWith(resolve(parent, 'owned-performance-')), 'CLEANUP');
    rmSync(actual, { recursive: true, force: true }); cleanup.temp = true;
  }
  check((!browser || cleanup.browser) && (!server || cleanup.server) && (!temp || cleanup.temp), 'CLEANUP');
}
console.log('OWNED_WORKBENCH_PERFORMANCE=' + JSON.stringify({ ...result, cleanup }));
