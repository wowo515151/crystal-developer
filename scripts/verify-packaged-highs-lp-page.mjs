import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { cpSync, mkdirSync } from 'node:fs';
import { emitDataViewerSolverScheduler, stageDataViewerHighsLP } from './stage-dataviewer-selected-solvers.mjs';
import { versionDataViewerAssets } from './version-dataviewer-assets.mjs';
import { rewriteOwnedModule } from './build-owned-workbench.mjs';
import { dirname, join, resolve } from 'node:path';
import { sendLocalText } from './local-static-host.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const check = (ok, code) => { if (!ok) throw Error(code); };
const profilePath = 'solver-pipeline/highs-lp-page-reference/profile-v2.json';
const chrome = '/opt/google/chrome/google-chrome';
const assets = [
  [897647765, 168194, '2ff9053ac85e9474a4ad9b373c5ed85b71e3c49c549b61d4551301debb6bbaf5'],
  [897647763, 4149570, '6d9b2ac11cf8e748df49ad1a55866dcc41ebf0669a907b4c7193fbeaa9cfe708'],
];
async function releaseAsset([id, size, pin]) {
  const response = await fetch('https://api.github.com/repos/ERGO-Code/highs-js/releases/assets/' + id, {
    headers: { Accept: 'application/octet-stream', Authorization: 'Bearer ' + process.env.GITHUB_TOKEN,
      'User-Agent': 'crystal-developer-highs-qualification', 'X-GitHub-Api-Version': '2022-11-28' },
    signal: AbortSignal.timeout(30000),
  });
  check(response.ok && response.body, 'ASSET_HTTP');
  const reader = response.body.getReader(), chunks = []; let n = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read(); if (done) break;
      n += value.length; check(n <= size, 'ASSET_SIZE'); chunks.push(Buffer.from(value));
    }
  } finally { await reader.cancel().catch(() => {}); }
  const bytes = Buffer.concat(chunks);
  check(n === size && sha(bytes) === pin, 'ASSET_PIN');
  return bytes;
}
let phase = 'HOST', code = 'FAILED', report, browser, server, temp, timer, origin;
const cleanup = { browserExitObserved: false, serverClosed: false, tempRemoved: false };
try {
  const expected = process.env.EXPECTED_SHA ?? '';
  check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer'
    && process.env.GITHUB_REF === 'refs/heads/main' && process.env.GITHUB_RUN_ATTEMPT === '1'
    && /^[0-9a-f]{40}$/.test(expected) && process.env.GITHUB_SHA === expected
    && process.env.GITHUB_EVENT_NAME === 'workflow_dispatch'
    && process.env.GITHUB_WORKFLOW_REF === 'wowo515151/crystal-developer/.github/workflows/packaged-highs-lp-page.yml@refs/heads/main'
    && process.version === 'v24.22.3' && process.env.ImageVersion === '20261129.29.1'
    && process.env.GITHUB_TOKEN && process.env.GITHUB_OUTPUT && !process.env.NODE_OPTIONS && !process.env.NODE_PATH, 'IDENTITY');
  check(execFileSync(chrome, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim()
    === 'Google Chrome 158.0.8127.88', 'BROWSER_VERSION');
  phase = 'STAGE';
  const parent = realpathSync(process.env.RUNNER_TEMP);
  temp = mkdtempSync(join(parent, 'highs-lp-'));
  const site = join(temp, 'site'); mkdirSync(join(site, 'dataviewer'), { recursive: true });
  cpSync('dataviewer/solvers', join(site, 'dataviewer/solvers'), { recursive: true, dereference: false,
    filter: source => !/first-party-(?:linear-rigid-rotor|cell-reciprocal-plane|fractional-phase-sum)-/.test(source) });
  emitDataViewerSolverScheduler(site);
  const assets = await stageDataViewerHighsLP(site);
  check(assets.version === '1.16.1' && assets.files.length === 3, 'PROFILE');
  versionDataViewerAssets(join(site, 'dataviewer'), expected);
  const fixture = join(site, 'solver-pipeline/highs-lp-page-reference');
  mkdirSync(fixture, { recursive: true });
  cpSync('solver-pipeline/highs-lp-page-reference/browser-fixture.mjs', join(fixture, 'browser-fixture.mjs'));
  phase = 'BROWSER';
  const nonce = createHash('sha256').update(temp + ':' + process.env.GITHUB_RUN_ID).digest('hex');
  let accept, reject;
  const outcome = new Promise((a, b) => { accept = a; reject = b; });
  void outcome.catch(() => {});
  const policy = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'";
  server = createServer(async (req, res) => {
    if (req.headers.host !== new URL(origin).host) { res.writeHead(403).end(); return; }
    if (req.method === 'GET' && req.url === '/?nonce=' + nonce) {
      sendLocalText(res, '<!doctype html><meta charset="utf-8"><script type="module" src="/solver-pipeline/highs-lp-page-reference/browser-fixture.mjs"></script>', 'text/html; charset=utf-8', 200, policy); return;
    }
    const url = new URL(req.url, origin);
    if (req.method === 'GET' && /^\/(?:dataviewer|solver-pipeline)\/[A-Za-z0-9_./-]+$/.test(url.pathname)
      && !url.pathname.split('/').includes('..') && (!url.search || url.search === '?v=' + expected
        || url.pathname === '/dataviewer/solvers/index.html')) {
      try {
        const file = join(site, '.' + url.pathname), actual = realpathSync(file);
        check(actual.startsWith(site + '\\') || actual.startsWith(site + '/'), 'PATH');
        const type = file.endsWith('.wasm') ? 'application/wasm' : file.endsWith('.html') ? 'text/html; charset=utf-8'
          : file.endsWith('.css') ? 'text/css; charset=utf-8' : file.endsWith('.json') ? 'application/json'
          : file.endsWith('.mjs') || file.endsWith('.js') ? 'text/javascript; charset=utf-8' : null;
        check(type, 'PATH'); sendLocalText(res, readFileSync(file), type, 200, policy); return;
      } catch { res.writeHead(404).end(); return; }
    }
    if (req.method !== 'POST' || req.url !== '/result' || req.headers.origin !== origin
      || req.headers['x-probe-nonce'] !== nonce) { res.writeHead(403).end(); return; }
    try {
      const chunks = []; let size = 0;
      for await (const chunk of req) { size += chunk.length; check(size <= 2048, 'REPORT_SIZE'); chunks.push(chunk); }
      const r = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (r.ok !== true) {
        const c = typeof r.code === 'string' && /^[A-Z_]{1,32}$/.test(r.code) ? r.code : 'UNCLASSIFIED';
        reject(Error('FIXTURE_' + c)); res.writeHead(200).end(); return;
      }
      check(r.ok === true, 'REPORT');
      res.writeHead(200).end(); accept(r);
    } catch { res.writeHead(400).end(); reject(Error('REPORT')); }
  });
  await new Promise((a, b) => { server.once('error', b); server.listen(0, '127.0.0.1', a); });
  origin = 'http://127.0.0.1:' + server.address().port;
  browser = spawn(chrome, ['--headless', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
    '--disable-component-update', '--disable-sync', '--disable-extensions', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--user-data-dir=' + join(temp, 'chrome'), origin + '/?nonce=' + nonce],
  { detached: true, stdio: ['ignore', 'ignore', 'ignore'],
    env: { PATH: process.env.PATH, HOME: temp, TMPDIR: temp, LANG: 'C.UTF-8' } });
  browser.once('error', () => reject(Error('BROWSER_SPAWN')));
  browser.once('exit', () => reject(Error('BROWSER_EXIT')));
  timer = setTimeout(() => reject(Error('BROWSER_TIMEOUT')), 90000);
  report = await outcome; code = 'PASS';
} catch (error) {
  const allowed = /^(IDENTITY|BROWSER_VERSION|PROFILE|PATH|SOURCE_PIN|ASSET_HTTP|ASSET_SIZE|ASSET_PIN|BROWSER_SPAWN|BROWSER_EXIT|BROWSER_TIMEOUT|REPORT|FIXTURE_[A-Z_]{1,32})$/;
  code = allowed.test(error?.message ?? '') ? error.message : 'UNCLASSIFIED';
} finally {
  clearTimeout(timer);
  if (browser?.pid) {
    try { process.kill(-browser.pid, 'SIGKILL'); } catch {}
    if (browser.exitCode === null && browser.signalCode === null)
      await new Promise(done => { const t = setTimeout(done, 2000); browser.once('exit', () => { clearTimeout(t); done(); }); });
    cleanup.browserExitObserved = browser.exitCode !== null || browser.signalCode !== null;
  }
  if (server?.listening) {
    server.closeAllConnections();
    await new Promise(done => { const t = setTimeout(done, 2000); server.close(() => { cleanup.serverClosed = true; clearTimeout(t); done(); }); });
  }
  if (temp) try {
    const actual = realpathSync(temp), parent = realpathSync(process.env.RUNNER_TEMP);
    check(dirname(actual) === parent && actual.startsWith(resolve(parent, 'highs-lp-')), 'CONTAINMENT');
    rmSync(actual, { recursive: true, force: true }); cleanup.tempRemoved = true;
  } catch {}
}
if (code === 'PASS' && !Object.values(cleanup).every(Boolean)) code = 'CLEANUP';

if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `phase=${phase}\ncode=${code}\n`);
// Only fixed metadata is emitted. No solver payload, browser logs, or error bodies.
if (code !== 'PASS') process.exitCode = 1;
