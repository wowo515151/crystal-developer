import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { emitDataViewerSolverScheduler, stageDataViewerWebgpuMd } from './stage-dataviewer-selected-solvers.mjs';
import { versionDataViewerAssets } from './version-dataviewer-assets.mjs';
import { sendLocalText } from './local-static-host.mjs';

const check = (ok, code) => { if (!ok) throw Error(code); };
let phase = 'IDENTITY', code = 'FAILED', temp, server, browser, timer, origin;
const cleanup = { browser: false, server: false, temp: false };
try {
  const expected = process.env.EXPECTED_SHA || '', probe = process.env.PROBE_ID || '';
  check(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted'
    && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' && process.env.GITHUB_REF === 'refs/heads/luna-webgpu-md-step-20261223'
    && process.env.GITHUB_EVENT_NAME === 'workflow_dispatch' && process.env.GITHUB_RUN_ATTEMPT === '1'
    && process.env.GITHUB_WORKFLOW_REF === 'wowo515151/crystal-developer/.github/workflows/packaged-webgpu-md.yml@refs/heads/luna-webgpu-md-step-20261223'
    && /^[a-f0-9]{40}$/.test(expected) && expected === process.env.GITHUB_SHA
    && /^[a-f0-9-]{36}$/.test(probe) && process.version === 'v24.22.3'
    && !process.env.NODE_OPTIONS && !process.env.NODE_PATH, 'IDENTITY');
  check(execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim() === expected, 'IDENTITY');
  const chrome = '/opt/google/chrome/google-chrome';
  check(execFileSync(chrome, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim()
    === 'Google Chrome 158.0.8127.88', 'BROWSER_VERSION');
  phase = 'STAGE';
  const parent = realpathSync(process.env.RUNNER_TEMP);
  temp = mkdtempSync(join(parent, 'packaged-webgpu-md-'));
  const site = join(temp, 'site'); mkdirSync(join(site, 'dataviewer'), { recursive: true });
  cpSync('dataviewer/solvers', join(site, 'dataviewer/solvers'), { recursive: true, dereference: false,
    filter: source => !/first-party-(?:linear-rigid-rotor|cell-reciprocal-plane|fractional-phase-sum)-/.test(source) });
  emitDataViewerSolverScheduler(site);
  process.env.WEBGPU_MD_STEP_CANDIDATE='true';
  await stageDataViewerWebgpuMd(site);
  const fixtureRoot = join(site, 'solver-pipeline/webgpu-md-runtime');
  mkdirSync(fixtureRoot, { recursive: true });
  cpSync('solver-pipeline/webgpu-md-runtime/fixture-coverage.mjs', join(fixtureRoot,'fixture-coverage.mjs'));
  versionDataViewerAssets(join(site, 'dataviewer'), expected);
  const entry = join(site, 'apps/web/owned-workbench/hosted-webgpu-md-step.mjs');
  mkdirSync(dirname(entry), { recursive: true });
  cpSync('apps/web/owned-workbench/hosted-webgpu-md-step.mjs', entry);
  phase = 'BROWSER';
  const nonce = createHash('sha256').update(temp + probe).digest('hex');
  let accept, reject;
  const outcome = new Promise((a, b) => { accept = a; reject = b; }); void outcome.catch(() => {});
  const policy = "default-src 'self'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'; worker-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'";
  server = createServer(async (request, response) => {
    if (request.headers.host !== new URL(origin).host) { response.writeHead(403).end(); return; }
    const url = new URL(request.url, origin);
    if (request.method === 'GET' && url.pathname === '/' && url.search === '?nonce=' + nonce) {
      sendLocalText(response, '<!doctype html><meta charset="utf-8"><script type="module" src="/apps/web/owned-workbench/hosted-webgpu-md-step.mjs"></script>', 'text/html; charset=utf-8', 200, policy); return;
    }
    if (request.method === 'POST' && url.pathname === '/__webgpu_md_result') {
      if (request.headers.origin !== origin || request.headers['x-probe-nonce'] !== nonce) { response.writeHead(403).end(); return; }
      try {
        const chunks = []; let size = 0;
        for await (const chunk of request) { size += chunk.length; check(size <= 128, 'REPORT'); chunks.push(chunk); }
        const report = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        check(['PASS','BASELINE','STEP','IDENTITY','REFERENCE','INVALID','OTHER'].includes(report.code), 'REPORT');
        response.writeHead(200).end(); accept(report.code);
      } catch { response.writeHead(400).end(); reject(Error('REPORT')); }
      return;
    }
    try {
      check(['GET','HEAD'].includes(request.method) && (!url.search || url.search === '?v=' + expected || (url.pathname === '/dataviewer/solvers/index.html' && /^\?solver=webgpu-md-lj-shifted(?:&optIn=webgpu-md)?$/.test(url.search)))
        && /^\/[A-Za-z0-9_./-]+$/.test(url.pathname) && !url.pathname.split('/').includes('..'), 'PATH');
      const file = resolve(site, '.' + url.pathname);
      check(file.startsWith(site + sep) && realpathSync(file).startsWith(site + sep), 'PATH');
      const type = ({'.js':'text/javascript; charset=utf-8','.mjs':'text/javascript; charset=utf-8',
        '.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json'})[extname(file)] ?? null;
      check(type, 'PATH'); sendLocalText(response, readFileSync(file), type, 200, policy);
    } catch { response.writeHead(404).end(); }
  });
  await new Promise((a, b) => { server.once('error', b); server.listen(0, '127.0.0.1', a); });
  origin = 'http://127.0.0.1:' + server.address().port;
  browser = spawn(chrome, ['--headless','--no-first-run','--no-default-browser-check','--disable-background-networking',
    '--disable-component-update','--disable-sync','--disable-extensions','--enable-unsafe-swiftshader',
    '--enable-unsafe-webgpu','--use-webgpu-adapter=swiftshader','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--user-data-dir=' + join(temp, 'chrome'), origin + '/?nonce=' + nonce], { detached: true, stdio: 'ignore',
    env: { PATH: process.env.PATH, HOME: temp, TMPDIR: temp, LANG: 'C.UTF-8' } });
  browser.once('error', () => reject(Error('BROWSER_SPAWN'))); browser.once('exit', () => reject(Error('BROWSER_EXIT')));
  timer = setTimeout(() => reject(Error('BROWSER_TIMEOUT')), 90000);
  code = await outcome;
} catch (error) {
  code = ['IDENTITY','BROWSER_VERSION','BROWSER_SPAWN','BROWSER_EXIT','BROWSER_TIMEOUT','REPORT'].includes(error?.message)
    ? error.message : 'STAGE_OR_HOST';
} finally {
  clearTimeout(timer);
  if (browser?.pid) {
    try { process.kill(-browser.pid, 'SIGKILL'); } catch {}
    if (browser.exitCode === null && browser.signalCode === null)
      await new Promise(done => { const t = setTimeout(done, 2000); browser.once('exit', () => { clearTimeout(t); done(); }); });
    cleanup.browser = browser.exitCode !== null || browser.signalCode !== null;
  }
  if (server?.listening) { server.closeAllConnections(); await new Promise(done => server.close(() => { cleanup.server = true; done(); })); }
  if (temp) try {
    const actual = realpathSync(temp), parent = realpathSync(process.env.RUNNER_TEMP);
    check(dirname(actual) === parent && actual.startsWith(join(parent, 'packaged-webgpu-md-')), 'CONTAINMENT');
    rmSync(actual, { recursive: true, force: true }); cleanup.temp = true;
  } catch {}
}
if (code === 'PASS' && !Object.values(cleanup).every(Boolean)) code = 'CLEANUP';
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `phase=${phase}\ncode=${code}\n`);
if (code !== 'PASS') process.exitCode = 1;
