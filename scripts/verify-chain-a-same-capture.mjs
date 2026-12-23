import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { finishChainAWorkbench } from './chain-a-workbench-cleanup.mjs';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';
import { sendLocalText } from './local-static-host.mjs';

const check = (value, code) => { if (!value) throw Error(code); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const profilePath = 'solver-pipeline/hosted-chain-a-same-capture/profile.json';
const profile = JSON.parse(readFileSync(profilePath, 'utf8'));
const protocolBytes = readFileSync('scripts/chain-a-diverse-cohort-protocol.json');
const protocol = JSON.parse(protocolBytes.toString('utf8'));
check(protocol.version === 1 && JSON.stringify(protocol.orderedCids) === JSON.stringify(['180','5234','5988']) &&
  protocol.selectionCid === '180', 'IDENTITY');
const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
check(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted' &&
  process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' && process.env.GITHUB_REF === 'refs/heads/main' &&
  /^[0-9a-f]{40}$/.test(expected) && process.env.GITHUB_SHA === expected &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(probe) &&
  process.env.GITHUB_RUN_ATTEMPT === '1' && process.versions.node === '24.22.3' &&
  process.env.ImageVersion === '20261129.29.1' && profile.version === 1, 'IDENTITY');
const chrome = '/opt/google/chrome/google-chrome';
check(execFileSync(chrome, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim() ===
  'Google Chrome 158.0.8127.88', 'BROWSER_VERSION');
for (const item of [...profile.files, ...profile.assets]) check(sha(readFileSync(item.path)) === item.sha256, 'SOURCE_PIN');
const manifest = JSON.parse(readFileSync('scripts/owned-workbench-manifest.json', 'utf8'));
const pins = new Set([...profile.files, ...profile.assets].map(item => item.path));
check([...manifest.modules, ...manifest.assets, ...manifest.notices, manifest.entry, manifest.html, manifest.style]
  .every(item => pins.has(item.path)), 'BUILD_INPUT_CLOSURE');
check(manifest.standalone?.html?.path === 'apps/web/chain-a/index.html' &&
  manifest.standalone?.style?.path === 'apps/web/chain-a/style.css' &&
  [manifest.standalone.html, manifest.standalone.style].every(item => pins.has(item.path)), 'BUILD_INPUT_CLOSURE');
const temp = mkdtempSync(join(process.env.RUNNER_TEMP, 'chain-a-genuine-'));
const cleanup = { browserExitObserved: false, groupSignal: null, serverClosed: false, tempRemoved: false };
let browser, server, timer, result, primaryFailure, serverStarted = false;
try {
  const built = buildOwnedWorkbench(join(temp, 'build'));
  const manifestBytes = readFileSync(join(built.output, 'workbench-build.json'));
  check(sha(manifestBytes) === built.manifestSHA256, 'BUILD_MANIFEST');
  const output = JSON.parse(manifestBytes.toString('utf8')), routes = new Map();
  for (const item of output.files) {
    check(/^[A-Za-z0-9_./-]+$/.test(item.path) && item.path.split('/').every(p => p && p !== '.' && p !== '..'), 'OUTPUT_PATH');
    const bytes = readFileSync(join(built.output, item.path));
    check(bytes.length === item.bytes && sha(bytes) === item.sha256, 'OUTPUT_PIN');
    routes.set('/' + item.path, bytes);
  }
  const fixture = 'apps/web/owned-workbench/hosted-chain-a-same-capture.mjs';
  const htmlPath = 'apps/web/chain-a/index.html', cssPath = 'apps/web/chain-a/style.css';
  check([fixture, htmlPath, cssPath].every(path => pins.has(path)) &&
    routes.has('/' + htmlPath) && routes.has('/' + cssPath) && routes.has('/apps/web/chain-a/entry.mjs'), 'FIXTURE_PIN');
  const bridge = 'apps/web/chain-a/hosted-capture-bridge.mjs';
  check(pins.has(bridge) && routes.has('/index.html'), 'FIXTURE_PIN');
  routes.set('/' + fixture, readFileSync(fixture)); routes.set('/' + bridge, readFileSync(bridge));
  const html = routes.get('/' + htmlPath).toString('utf8'), entry = '<script type="module" src="/apps/web/chain-a/entry.mjs"></script>';
  check(html.split(entry).length === 2, 'HTML_BINDING');
  routes.set('/standalone-test.html', Buffer.from(html.replace(entry, '<script type="module" src="/' + bridge + '"></script>')));
  const home = routes.get('/index.html').toString('utf8');
  const wbEntry = '<script type="module" src="./apps/web/owned-workbench/entry.mjs"></script>';
  check(home.split(wbEntry).length === 2, 'HTML_BINDING');
  routes.set('/index.html', Buffer.from(home.replace(wbEntry, '<script type="module" src="/' + fixture + '"></script>')));  const nonce = randomBytes(24).toString('hex');
  const policy = "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self' https://pubchem.ncbi.nlm.nih.gov; object-src 'none'; base-uri 'none'; frame-ancestors 'self'";
  let accept, reject, origin;
  const outcome = new Promise((resolve, fail) => { accept = resolve; reject = fail; });
  server = createServer(async (request, response) => {
    if (request.headers.host !== new URL(origin).host) { response.writeHead(400); response.end(); return; }
    if (request.method === 'POST' && request.url === '/__chain_a_same_capture') {
      if (request.headers.origin !== origin || request.headers['x-fixture-nonce'] !== nonce) {
        response.writeHead(403); response.end(); return;
      }
      try {
        let body = '';
        for await (const chunk of request) { body += chunk; check(body.length <= 2048, 'REPORT_SIZE'); }
        const report = JSON.parse(body);
        const fields = report.ok === true ? ['ok','phase','requested','selected','captureSHA256','sourceSHA256','artifactSHA256',
          'standalonePackageSHA256','workbenchPackageSHA256','statuses','counts','importedInert'] : ['ok','phase'];
        check(report && Object.keys(report).length === fields.length && fields.every(k => Object.hasOwn(report,k)) &&
          typeof report.ok === 'boolean' && /^[A-Z_]{1,40}$/.test(report.phase), 'REPORT_SHAPE');
        if (report.ok) check(report.phase === 'COMPLETE' && report.requested === 3 && report.selected === '180' &&
          report.importedInert === true && ['captureSHA256','sourceSHA256','artifactSHA256','standalonePackageSHA256','workbenchPackageSHA256']
            .every(k => /^[0-9a-f]{64}$/.test(report[k])) && Array.isArray(report.statuses) && report.statuses.length === 3 &&
          report.statuses.every(v => ['succeeded','rejected','cancelled','failed','unavailable'].includes(v)) &&
          report.counts?.requested === 3 && report.counts?.scientificallyQualified === 0 &&
          Object.values(report.counts).every(n => Number.isSafeInteger(n) && n >= 0 && n <= 3), 'REPORT_VALUES');
        response.writeHead(200); response.end(); accept(report);
      } catch { response.writeHead(400); response.end(); reject(Error('REPORT_PARSE')); }
      return;
    }
    const url = new URL(request.url, origin), path = url.pathname, bytes = routes.get(path);
    if (request.method !== 'GET' || !bytes || (url.search && !(path === '/index.html' && url.search === '?nonce=' + nonce))) {
      response.writeHead(404); response.end(); return;
    }
    const type = path.endsWith('.html') ? 'text/html; charset=utf-8' : path.endsWith('.css') ? 'text/css; charset=utf-8' :
      path.endsWith('.json') ? 'application/json; charset=utf-8' : /\.(mjs|js)$/.test(path) ? 'text/javascript; charset=utf-8' : 'application/octet-stream';
    sendLocalText(response, bytes, type, 200, policy);
  });
  await new Promise((resolve, fail) => { server.once('error', fail); server.listen(0, '127.0.0.1', resolve); });
  serverStarted = true; origin = 'http://127.0.0.1:' + server.address().port;
  browser = spawn(chrome, ['--headless', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
    '--disable-component-update', '--disable-sync', '--disable-extensions',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE pubchem.ncbi.nlm.nih.gov',
    '--user-data-dir=' + join(temp, 'chrome'), origin + '/index.html?nonce=' + nonce],
    { detached: true, stdio: 'ignore' });
  browser.once('error', () => reject(Error('BROWSER_SPAWN')));
  browser.once('exit', () => reject(Error('BROWSER_EXIT')));
  timer = setTimeout(() => reject(Error('BROWSER_TIMEOUT')), 120000);
  const report = await outcome;
  check(report.ok === true, 'FIXTURE_' + report.phase);
  result = { sourceCommit: expected, probeId: probe, runId: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT,
    node: process.versions.node, imageVersion: process.env.ImageVersion, chrome: '158.0.8127.88',
    profileSHA256: sha(readFileSync(profilePath)), protocolSHA256: sha(protocolBytes), buildManifestSHA256: built.manifestSHA256, report };
} catch (error) { primaryFailure = error; throw error; }
finally { await finishChainAWorkbench({ browser, server, serverStarted, timer, temp, runnerTemp: process.env.RUNNER_TEMP, cleanup }, primaryFailure); }
export const evidence = { ...result, cleanup };
