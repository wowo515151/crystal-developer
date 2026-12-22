import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { emitDataViewerSolverScheduler } from './stage-dataviewer-selected-solvers.mjs';
import { stageDataViewerOrtWasm } from './stage-dataviewer-ort-wasm.mjs';
import { versionDataViewerAssets } from './version-dataviewer-assets.mjs';
import { sendLocalText } from './local-static-host.mjs';
import { ORT_CODES } from '../dataviewer/solvers/adapters/ort-matrix-contract.mjs';

const check = (ok, code) => { if (!ok) throw Error(code); };
const sha = b => createHash('sha256').update(b).digest('hex');
let phase = 'IDENTITY', code = 'FAILED', temp, server, browser, timer, origin, report;
const cleanup = { browser: false, server: false, temp: false };
try {
  const expected = process.env.EXPECTED_SHA || '', probe = process.env.PROBE_ID || '';
  const chrome = '/opt/google/chrome/google-chrome';
  check(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted'
    && process.env.RUNNER_OS === 'Linux' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer'
    && process.env.GITHUB_REF === 'refs/heads/main' && process.env.GITHUB_EVENT_NAME === 'workflow_dispatch'
    && process.env.GITHUB_RUN_ATTEMPT === '1'
    && process.env.GITHUB_WORKFLOW_REF === 'wowo515151/crystal-developer/.github/workflows/ort-wasm-packaged.yml@refs/heads/main'
    && /^[a-f0-9]{40}$/.test(expected) && expected === process.env.GITHUB_SHA && /^[a-f0-9-]{36}$/.test(probe)
    && process.version === 'v24.22.3' && process.env.ImageVersion === '20261129.29.1'
    && !process.env.NODE_OPTIONS && !process.env.NODE_PATH, 'IDENTITY');
  check(execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim() === expected
    && execFileSync(chrome, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim()
      === 'Google Chrome 158.0.8127.88', 'IDENTITY');
  phase = 'SOURCE';
  const profile = JSON.parse(readFileSync('solver-pipeline/ort-wasm-packaged/profile.json', 'utf8'));
  check(profile.version === 1 && profile.files.length > 70 && profile.files.length <= 100, 'PROFILE');
  for (const f of profile.files) {
    check(/^(scripts|packages|dataviewer|solver-pipeline)\/[A-Za-z0-9_./-]+$/.test(f.path)
      && f.path.split('/').every(p => p && p !== '.' && p !== '..') && sha(readFileSync(f.path)) === f.sha256, 'SOURCE');
  }
  phase = 'COPY';
  const parent = realpathSync(process.env.RUNNER_TEMP);
  temp = mkdtempSync(join(parent, 'ort-packaged-'));
  const site = join(temp, 'site'); mkdirSync(site);
  for (const f of profile.files.filter(f => f.path.startsWith('dataviewer/solvers/')
    || f.path === 'solver-pipeline/ort-wasm-reference/browser-fixture.mjs')) {
    const target = join(site, f.path); mkdirSync(dirname(target), { recursive: true }); copyFileSync(f.path, target);
  }
  phase = 'SCHEDULER';
  emitDataViewerSolverScheduler(site);
  phase = 'ASSETS';
  const assets = await stageDataViewerOrtWasm(site);
  check(assets.inventory.length === 5 && assets.provider === 'wasm', 'STAGE');
  phase = 'VERSION';
  versionDataViewerAssets(join(site, 'dataviewer'), expected);
  phase = 'BROWSER';
  const nonce = sha(Buffer.from(temp + probe));
  let accept, reject;
  const outcome = new Promise((a, b) => { accept = a; reject = b; }); void outcome.catch(() => {});
  const policy = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
  server = createServer(async (req, res) => {
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    if (req.headers.host !== new URL(origin).host) { res.writeHead(403).end(); return; }
    const url = new URL(req.url, origin);
    if (req.method === 'GET' && url.pathname === '/' && url.search === '?nonce=' + nonce) {
      sendLocalText(res, '<!doctype html><meta charset="utf-8"><script type="module" src="/solver-pipeline/ort-wasm-reference/browser-fixture.mjs"></script>', 'text/html; charset=utf-8', 200, policy); return;
    }
    if (req.method === 'POST' && url.pathname === '/result' && req.headers.origin === origin
      && req.headers['x-probe-nonce'] === nonce) {
      try {
        const chunks = []; let size = 0;
        for await (const chunk of req) { size += chunk.length; check(size <= 1024, 'REPORT'); chunks.push(chunk); }
        const r = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        check((r.code === 'PASS' || r.code === 'ORT_FIXTURE' || ORT_CODES.includes(r.code))
          && [r.checked, r.workers, r.messages].every(n => Number.isSafeInteger(n) && n >= 0 && n <= 1000), 'REPORT');
        if (r.code === 'PASS') check(r.checked === 2 && r.workers >= 2 && r.messages >= 2, 'REPORT');
        res.writeHead(200).end(); accept(r);
      } catch { res.writeHead(400).end(); reject(Error('REPORT')); }
      return;
    }
    try {
      check(req.method === 'GET' && (!url.search || url.search === '?v=' + expected)
        && /^\/[A-Za-z0-9_./-]+$/.test(url.pathname) && !url.pathname.split('/').includes('..'), 'PATH');
      const file = resolve(site, '.' + url.pathname);
      check(file.startsWith(site + sep) && realpathSync(file).startsWith(site + sep), 'PATH');
      const type = extname(file) === '.wasm' ? 'application/wasm' : ['.mjs', '.js'].includes(extname(file)) ? 'text/javascript; charset=utf-8' : null;
      check(type, 'PATH'); sendLocalText(res, readFileSync(file), type, 200, policy);
    } catch { res.writeHead(404).end(); }
  });
  await new Promise((a, b) => { server.once('error', b); server.listen(0, '127.0.0.1', a); });
  origin = 'http://127.0.0.1:' + server.address().port;
  browser = spawn(chrome, ['--headless', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
    '--disable-component-update', '--disable-sync', '--disable-extensions',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--user-data-dir=' + join(temp, 'chrome'), origin + '/?nonce=' + nonce],
  { detached: true, stdio: 'ignore', env: { PATH: process.env.PATH, HOME: temp, TMPDIR: temp, LANG: 'C.UTF-8' } });
  browser.once('error', () => reject(Error('BROWSER'))); browser.once('exit', () => reject(Error('BROWSER')));
  timer = setTimeout(() => reject(Error('TIMEOUT')), 120000);
  report = await outcome; code = report.code === 'PASS' ? 'PASS' : 'CAPABILITY_FAILED';
} catch (e) {
  code = ['IDENTITY', 'PROFILE', 'SOURCE', 'STAGE', 'ORT_STAGE_ARCHIVE', 'ORT_STAGE_WRITE', 'REPORT', 'BROWSER', 'TIMEOUT'].includes(e?.message) ? e.message : 'UNCLASSIFIED';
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
    check(dirname(actual) === parent && actual.startsWith(join(parent, 'ort-packaged-')), 'CONTAINMENT');
    rmSync(actual, { recursive: true, force: true }); cleanup.temp = true;
  } catch {}
}
if (code === 'PASS' && !Object.values(cleanup).every(Boolean)) code = 'CLEANUP';
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `phase=${phase}\ncode=${code}\nwasm=${report?.code ?? 'NOT_RUN'}\n`);
if (code !== 'PASS') process.exitCode = 1;
