import { compareCapturedCID180 } from './hosted-cid180-artifact-bridge.mjs';
import { finishChainBWorkbench } from './chain-b-workbench-cleanup.mjs';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { stageSolverPackages } from './stage-solver-packages.mjs';
import { dirname, join, resolve } from 'node:path';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';
import { sendLocalText } from './local-static-host.mjs';

const check = (condition, code) => { if (!condition) throw Error(code); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const profilePath = 'solver-pipeline/hosted-cid180-artifact-diagnostic/profile.json';
const profile = JSON.parse(readFileSync(profilePath, 'utf8'));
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
check([...manifest.modules, ...(manifest.browserWorkers ?? []), ...manifest.assets, ...manifest.notices, manifest.entry, manifest.html, manifest.style,
  ...(manifest.standalone ? [manifest.standalone.html, manifest.standalone.style] : []),
  ...(manifest.standaloneChainB ? [manifest.standaloneChainB.html] : [])]
  .every(item => pins.has(item.path)), 'BUILD_INPUT_CLOSURE');
const spec = JSON.parse(readFileSync('solver-pipeline/packages.json')).packages.find(p => p.name === 'openchemlib');
check(spec.version === '9.26.0' && spec.license === 'BSD-3-Clause' && spec.url === 'https://registry.npmjs.org/openchemlib/-/openchemlib-9.26.0.tgz' && spec.integrity === 'sha512-pbB641c9ykhZC8eRjqQzaaYhMOWiyp2RTsZo/fvgw7fie6fvMkgzsSvK+6/ERSOTZzyZ4X8ukhJG/MxI7aGFMA==', 'OCL_PIN');
const assets = resolve('assets/solvers'), evidence = resolve('dataviewer-evidence/solver-packages.json');
check(!existsSync(assets) && !existsSync(evidence), 'STAGING_COLLISION');
const temp = mkdtempSync(join(process.env.RUNNER_TEMP, 'cid180-artifact-diagnostic-'));
const cleanup = { browserExitObserved: false, groupSignal: null, serverClosed: false, tempRemoved: false };
let browser, server, timer, result, primaryFailure, serverStarted = false, stagingStarted = false;
try {
  const manifestPath = join(temp, 'manifest.json');
  writeFileSync(manifestPath, JSON.stringify({schema:1,packages:[spec]}), {flag:'wx'});
  stagingStarted = true;
  const staged = await stageSolverPackages(resolve('.'), manifestPath);
  check(staged.packages[0].archiveSHA256 === 'e0f1a844efa178e4000ecf22c88006fff55cc19e1ef374ccf8180fbf5bb946f2', 'ARCHIVE');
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
  for (const name of ['openchemlib.js','resources.json']) routes.set('/assets/solvers/' + name, readFileSync(join(assets, name)));
  routes.set('/assets/solvers/chain-b-captured-worker.mjs', readFileSync('scripts/chain-b-captured-browser-worker.mjs'));
  routes.set('/assets/solvers/chain-b-runtime.json', readFileSync('scripts/chain-b-runtime-identity.json'));
  const fixture = 'apps/web/owned-workbench/hosted-cid180-artifact-diagnostic.mjs';
  check(pins.has(fixture), 'FIXTURE_PIN'); routes.set('/' + fixture, readFileSync(fixture));
  const html = routes.get('/index.html').toString('utf8');
  check(html.split('</body>').length === 2, 'HTML_BINDING');
  routes.set('/index.html', Buffer.from(html.replace('</body>', '<script type="module" src="/' + fixture + '"></script>\n</body>')));
  const nonce = randomBytes(24).toString('hex');
  const policy = "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self' https://pubchem.ncbi.nlm.nih.gov; object-src 'none'; base-uri 'none'; frame-ancestors 'self'";
  let accept, reject, origin, bridgeUsed = false;
  const outcome = new Promise((resolve, fail) => { accept = resolve; reject = fail; });
  server = createServer(async (request, response) => {
    if (request.headers.host !== new URL(origin).host) { response.writeHead(400); response.end(); return; }
    if (request.url === '/__genuine_chain_b_sdk_bridge' && request.method === 'POST') {
      if (bridgeUsed || request.headers.origin !== origin || request.headers['x-fixture-nonce'] !== nonce) {
        response.writeHead(403); response.end(); return;
      }
      bridgeUsed = true;
      try {
        const chunks = []; let size = 0;
        for await (const chunk of request) { size += chunk.length; check(size <= 1200000, 'BRIDGE_SIZE'); chunks.push(chunk); }
        const summary = await compareCapturedCID180(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        response.writeHead(200, {'Content-Type':'application/json','Cache-Control':'no-store'});
        response.end(JSON.stringify(summary));
      } catch (error) {
        const code = ['INPUT','CONTROLS','RUN','SUMMARY','SELECT','INSPECT','LIFECYCLE'].map(s => 'SDK_BRIDGE_' + s).includes(error?.message)
          ? error.message : 'SDK_BRIDGE_INPUT';
        response.writeHead(400, {'Content-Type':'application/json','Cache-Control':'no-store'});
        response.end(JSON.stringify({code}));
      }
      return;
    }
    if (request.method === 'POST' && request.url === '/__genuine_chain_b_sdk_parity') {
      if (request.headers.origin !== origin || request.headers['x-fixture-nonce'] !== nonce) {
        response.writeHead(403); response.end(); return;
      }
      try {
        let body = '';
        for await (const chunk of request) { body += chunk; check(body.length <= 2048, 'REPORT_SIZE'); }
        const report = JSON.parse(body);
        const fields = report.ok === true ? ['ok','phase','atoms','successful','bindings','comparison'] : ['ok','phase'];
        check(report && Object.keys(report).length === fields.length && fields.every(k => Object.hasOwn(report,k)) &&
          typeof report.ok === 'boolean' && typeof report.phase === 'string' && /^[A-Z_]{1,90}$/.test(report.phase), 'REPORT_SHAPE');
        if (report.ok) check(report.phase === 'COMPLETE' && Number.isSafeInteger(report.atoms) && report.atoms >= 2 && report.atoms <= 32 &&
          Number.isSafeInteger(report.successful) && report.successful >= 1 && report.successful <= 2, 'REPORT_VALUES');
        if (report.ok) {
          const c = report.comparison; check(c && ['EXACT','STRUCTURAL_DIFFERENCE','NUMERIC_WITHIN_DIAGNOSTIC_TOLERANCE','NUMERIC_BEYOND_DIAGNOSTIC_TOLERANCE'].includes(c.outcome) && c.tolerance === 1e-8 && Number.isFinite(c.maxCoordinate) && Number.isFinite(c.maxEnergy) && typeof c.valid === 'boolean' && c.groups && Object.keys(c.groups).length === 6 && ['identity','attempts','mapping','preparation','coordinates','energies'].every(k => typeof c.groups[k] === 'boolean'), 'REPORT_VALUES');
          const hashes = ['captureSHA256','graphSHA256','browserEnsemble','nativeEnsemble','browserCandidate','nativeCandidate'];
          const keys = [...hashes,'browserSeed','nativeSeed'], value = report.bindings;
          check(value && Object.keys(value).length === keys.length &&
            hashes.every(k => typeof value[k] === 'string' && /^[a-f0-9]{64}$/.test(value[k])) &&
            ['browserSeed','nativeSeed'].every(k => [1,2].includes(value[k])), 'REPORT_BINDINGS');
        }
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
  check(report.ok === true && bridgeUsed, 'FIXTURE_' + report.phase);
  result = { sourceCommit: expected, probeId: probe, runId: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT,
    node: process.versions.node, imageVersion: process.env.ImageVersion, chrome: '158.0.8127.88',
    profileSHA256: sha(readFileSync(profilePath)), buildManifestSHA256: built.manifestSHA256, buildFiles: built.files, report, crossRuntimeQualified:false };
} catch (error) { primaryFailure = error; }
finally {
  await finishChainBWorkbench({browser, server, serverStarted, timer, temp, runnerTemp:process.env.RUNNER_TEMP,
    assets, evidence, stagingStarted, cleanup}, primaryFailure);
}
if (primaryFailure) throw primaryFailure;
check(process.env.GITHUB_OUTPUT && result?.report?.ok, 'OUTPUT');
appendFileSync(process.env.GITHUB_OUTPUT, 'atoms=' + result.report.atoms +
  '\nsuccessful=' + result.report.successful + '\n' +
  Object.entries(result.report.bindings).map(([key,value]) => key + '=' + value + '\n').join('') +
  'sameEnsemble=' + (result.report.bindings.browserEnsemble === result.report.bindings.nativeEnsemble) + '\n' +
  'sameCandidate=' + (result.report.bindings.browserCandidate === result.report.bindings.nativeCandidate) + '\n' +
  'sameSeed=' + (result.report.bindings.browserSeed === result.report.bindings.nativeSeed) + '\n' +
  'comparison=' + JSON.stringify(result.report.comparison) + '\n' +
  'crossRuntimeQualified=false\n');
console.log('GENUINE_CHAIN_B_SDK_SELECTION_OBSERVATION=' + JSON.stringify({ ...result, cleanup }));
