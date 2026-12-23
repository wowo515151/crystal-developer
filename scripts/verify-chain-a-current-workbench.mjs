import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { finishChainAWorkbench } from './chain-a-workbench-cleanup.mjs';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';
import { sendLocalText } from './local-static-host.mjs';

const check = (condition, code) => { if (!condition) throw Error(code); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const profilePath = 'solver-pipeline/hosted-chain-a-current-workbench-v3/profile.json';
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
  const fixture = 'apps/web/owned-workbench/hosted-chain-a-diverse-workbench.mjs';
  check(pins.has(fixture), 'FIXTURE_PIN'); routes.set('/' + fixture, readFileSync(fixture));
  const html = routes.get('/index.html').toString('utf8');
  check(html.split('</body>').length === 2, 'HTML_BINDING');
  routes.set('/index.html', Buffer.from(html.replace('</body>', '<script type="module" src="/' + fixture + '"></script>\n</body>')));
  const nonce = randomBytes(24).toString('hex');
  const policy = "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self' https://pubchem.ncbi.nlm.nih.gov; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
  let accept, reject, origin;
  const outcome = new Promise((resolve, fail) => { accept = resolve; reject = fail; });
  server = createServer(async (request, response) => {
    if (request.headers.host !== new URL(origin).host) { response.writeHead(400); response.end(); return; }
    if (request.method === 'POST' && request.url === '/__chain_a_diverse_workbench') {
      if (request.headers.origin !== origin || request.headers['x-fixture-nonce'] !== nonce) {
        response.writeHead(403); response.end(); return;
      }
      try {
        let body = '';
        for await (const chunk of request) { body += chunk; check(body.length <= 2048, 'REPORT_SIZE'); }
        const report = JSON.parse(body);
        const fields = report.ok === true ? ['ok','phase','acquisition','inspection','projectReopen','sourceBoundExport','inertReopen','requested',
          'selectedCID','counts','outcomes','coverage','captureSHA256','sourceSHA256','packageSHA256'] : ['ok','phase'];
        check(report && Object.keys(report).length === fields.length && fields.every(k => Object.hasOwn(report, k)) &&
          typeof report.ok === 'boolean' && typeof report.phase === 'string' && /^[A-Z_]{1,40}$/.test(report.phase), 'REPORT_SHAPE');
        if (report.ok) check(report.phase === 'COMPLETE' && report.requested === 3 &&
          fields.slice(2, 7).every(k => report[k] === true) && report.selectedCID === '180' &&
          ['captureSHA256','sourceSHA256','packageSHA256'].every(k => /^[0-9a-f]{64}$/.test(report[k])) &&
          report.counts && Object.keys(report.counts).sort().join(',') ===
            ['requested','captured','unavailable','eligible','completed','rejected','cancelled','failed','scientificallyQualified'].sort().join(',') &&
          Object.values(report.counts).every(n => Number.isSafeInteger(n) && n >= 0 && n <= 3) &&
          report.counts.requested === 3 && report.counts.scientificallyQualified === 0 &&
          Array.isArray(report.outcomes) && report.outcomes.length === 3 && report.outcomes.every((row, index) =>
            Object.keys(row).sort().join(',') === ['cid','status','reason','dimension','atomCount','sourceSHA256'].sort().join(',') &&
            row.cid === ['180','5234','5988'][index] && /^[a-z_]{1,24}$/.test(row.status) &&
            ['NONE','NOT_3D','ATOM_LIMIT','UNAVAILABLE','OTHER'].includes(row.reason) &&
            [null,2,3].includes(row.dimension) && (row.atomCount === null || Number.isSafeInteger(row.atomCount) && row.atomCount > 0 && row.atomCount <= 999) &&
            (row.dimension === null ? row.sourceSHA256 === null : /^[0-9a-f]{64}$/.test(row.sourceSHA256))) &&
          report.outcomes[0].sourceSHA256 === report.sourceSHA256 &&
          report.counts.captured === report.outcomes.filter(row => row.dimension !== null).length &&
          report.counts.completed === report.outcomes.filter(row => row.status === 'succeeded').length &&
          report.counts.rejected === report.outcomes.filter(row => row.status === 'rejected').length &&
          Object.keys(report.coverage).sort().join(',') === 'salt2D,sizeRejected' &&
          report.coverage.salt2D === (report.outcomes[1].dimension === 2 && report.outcomes[1].reason === 'NOT_3D') &&
          report.coverage.sizeRejected === (report.outcomes[2].reason === 'ATOM_LIMIT'), 'REPORT_VALUES');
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
  serverStarted = true;
  origin = 'http://127.0.0.1:' + server.address().port;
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
    profileSHA256: sha(readFileSync(profilePath)), protocolSHA256: sha(protocolBytes), buildManifestSHA256: built.manifestSHA256, buildFiles: built.files, report };
} catch (error) {
  primaryFailure = error;
  throw error;
} finally {
  await finishChainAWorkbench({ browser, server, serverStarted, timer, temp, runnerTemp: process.env.RUNNER_TEMP, cleanup }, primaryFailure);
}
export const evidence = { ...result, cleanup };
