import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, appendFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { rewriteOwnedModule } from './build-owned-workbench.mjs';
import { sendLocalText } from './local-static-host.mjs';
import { readJaxPackage, digest } from './jax-webgpu-package.mjs';

const check = (ok, code) => { if (!ok) throw Error(code); };
const chrome = '/opt/google/chrome/google-chrome';
const pins = {
  'dist/index.js': 'f78802b7a4477035476970b8d6fea447bf1c3c482b2f9b25d696ef0aa05c7bfa',
  'dist/backend-VHJoW5ib.js': '225aad8870e47909e20813f20723f26d383513b3e633682c1990d8e3b4172463',
  'dist/rolldown-runtime-D7D4PA-g.js': '16a983b80655888fa521be8504570aef2fc3713d1a723ff439beddac3a2428c3',
  'dist/webgl-DTI6d0O3.js': '118d6ca6d78b7a426b07f907abcb85b540f8478eaa9defdc0a9d4e9a31e397e5',
  'dist/webgpu-N3kimH-3.js': 'bdf429013407a71a79dace684eccf34a038867cb80fc43e79c56460064ed8894',
  'LICENSE': 'b9de91fdc4f72bb4e49ad8b57306163bea46f6da7293c08f3b28a922727a952c',
};
let phase = 'IDENTITY', code = 'FAILED', browser, server, temp, timer, origin;
const cleanup = { browser: false, server: false, temp: false };
try {
  check(process.env.GITHUB_ACTIONS === 'true' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer'
    && process.env.GITHUB_REF === 'refs/heads/main' && process.env.GITHUB_RUN_ATTEMPT === '1'
    && process.env.GITHUB_EVENT_NAME === 'workflow_dispatch' && process.env.HOSTED_EXECUTION_AUTHORIZED === 'true'
    && process.env.GITHUB_WORKFLOW_REF === 'wowo515151/crystal-developer/.github/workflows/jax-webgpu-browser.yml@refs/heads/main'
    && /^[0-9a-f]{40}$/.test(process.env.EXPECTED_SHA ?? '') && process.env.GITHUB_SHA === process.env.EXPECTED_SHA
    && /^[0-9a-f-]{36}$/.test(process.env.PROBE_ID ?? '') && process.env.GITHUB_OUTPUT
    && !process.env.NODE_OPTIONS && !process.env.NODE_PATH && process.version === 'v24.22.3'
    && process.env.ImageVersion === '20261129.29.1', 'IDENTITY');
  check(execFileSync(chrome, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim()
    === 'Google Chrome 158.0.8127.88', 'BROWSER_VERSION');
  phase = 'SOURCE';
  const profile = JSON.parse(readFileSync('solver-pipeline/jax-webgpu-reference/profile.json', 'utf8'));
  check(profile.version === 1 && profile.files.length > 70 && profile.files.length <= 110, 'PROFILE');
  const allowed = new Set(profile.files.map(f => f.path)), routes = new Map();
  check(allowed.size === profile.files.length, 'PROFILE');
  // This one module is served from the independently pinned package below.
  allowed.add('dataviewer/solvers/adapters/jax-runtime/index.js');
  for (const file of profile.files) {
    check(/^(scripts|packages|dataviewer|solver-pipeline)\/[A-Za-z0-9_./-]+$/.test(file.path)
      && file.path.split('/').every(p => p && p !== '.' && p !== '..'), 'PATH');
    const bytes = readFileSync(file.path);
    check(digest(bytes) === file.sha256, 'SOURCE_PIN');
    if (file.path.startsWith('dataviewer/') || file.path.startsWith('packages/')
      || file.path === 'solver-pipeline/jax-webgpu-reference/browser-fixture.mjs') {
      const source = bytes.toString('utf8');
      const body = rewriteOwnedModule(file.path.endsWith('.ts') ? stripTypeScriptTypes(source, { mode: 'strip' }) : source,
        file.path, allowed);
      routes.set('/' + (file.path.endsWith('.ts') ? file.path.slice(0, -3) + '.js' : file.path), Buffer.from(body));
    }
  }
  phase = 'PACKAGE';
  const files = await readJaxPackage();
  for (const [path, pin] of Object.entries(pins)) {
    const bytes = files.get(path);
    check(bytes && digest(bytes) === pin, 'ASSET_PIN');
    if (path.startsWith('dist/')) routes.set('/dataviewer/solvers/adapters/jax-runtime/' + path.slice(5), bytes);
  }
  phase = 'BROWSER';
  const parent = realpathSync(process.env.RUNNER_TEMP);
  temp = mkdtempSync(join(parent, 'jax-webgpu-'));
  const nonce = createHash('sha256').update(temp + ':' + process.env.GITHUB_RUN_ID).digest('hex');
  let accept, reject;
  const outcome = new Promise((a, b) => { accept = a; reject = b; });
  void outcome.catch(() => {});
  const policy = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
  server = createServer(async (req, res) => {
    if (req.headers.host !== new URL(origin).host) { res.writeHead(403).end(); return; }
    if (req.method === 'GET' && req.url === '/?nonce=' + nonce) {
      sendLocalText(res, '<!doctype html><meta charset="utf-8"><script type="module" src="/solver-pipeline/jax-webgpu-reference/browser-fixture.mjs"></script>', 'text/html; charset=utf-8', 200, policy); return;
    }
    if (req.method === 'GET' && routes.has(req.url)) {
      sendLocalText(res, routes.get(req.url), 'text/javascript; charset=utf-8', 200, policy); return;
    }
    if (req.method !== 'POST' || req.url !== '/result' || req.headers.origin !== origin
      || req.headers['x-probe-nonce'] !== nonce) { res.writeHead(403).end(); return; }
    try {
      const chunks = []; let n = 0;
      for await (const chunk of req) { n += chunk.length; check(n <= 256, 'REPORT'); chunks.push(chunk); }
      const r = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      check(['PASS','REGISTRY','INVALID','GPU_SOLVE','JAX_BINDING','JAX_WEBGPU','JAX_IMPORT','JAX_SOLVE','JAX_HOST','REFERENCE','CANCEL'].includes(r.code), 'REPORT');
      res.writeHead(200).end(); accept(r);
    } catch { res.writeHead(400).end(); reject(Error('REPORT')); }
  });
  await new Promise((a, b) => { server.once('error', b); server.listen(0, '127.0.0.1', a); });
  origin = 'http://127.0.0.1:' + server.address().port;
  browser = spawn(chrome, ['--headless', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
    '--disable-component-update', '--disable-sync', '--disable-extensions', '--enable-unsafe-webgpu',
    '--enable-unsafe-swiftshader', '--use-webgpu-adapter=swiftshader',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--user-data-dir=' + join(temp, 'chrome'),
    origin + '/?nonce=' + nonce], { detached: true, stdio: ['ignore','ignore','ignore'],
    env: { PATH: process.env.PATH, HOME: temp, TMPDIR: temp, LANG: 'C.UTF-8' } });
  browser.once('error', () => reject(Error('BROWSER_SPAWN')));
  browser.once('exit', () => reject(Error('BROWSER_EXIT')));
  timer = setTimeout(() => reject(Error('BROWSER_TIMEOUT')), 90000);
  const report = await outcome;
  check(report.ok === true && report.code === 'PASS', report.code);
  code = 'PASS';
} catch (e) {
  const allowed = /^(IDENTITY|BROWSER_VERSION|PROFILE|PATH|SOURCE_PIN|ASSET_PIN|HTTP|SIZE|INTEGRITY|TAR_PATH|TAR_SIZE|TAR_COUNT|PACKAGE|BROWSER_SPAWN|BROWSER_EXIT|BROWSER_TIMEOUT|REPORT|REGISTRY|INVALID|GPU_SOLVE|JAX_BINDING|JAX_WEBGPU|JAX_IMPORT|JAX_SOLVE|JAX_HOST|REFERENCE|CANCEL)$/;
  code = allowed.test(e?.message ?? '') ? e.message : 'UNCLASSIFIED';
} finally {
  clearTimeout(timer);
  if (browser?.pid) {
    try { process.kill(-browser.pid, 'SIGKILL'); } catch {}
    if (browser.exitCode === null && browser.signalCode === null)
      await new Promise(done => { const t = setTimeout(done, 2000); browser.once('exit', () => { clearTimeout(t); done(); }); });
    cleanup.browser = browser.exitCode !== null || browser.signalCode !== null;
  }
  if (server?.listening) {
    server.closeAllConnections();
    await new Promise(done => { const t = setTimeout(done, 2000); server.close(() => { cleanup.server = true; clearTimeout(t); done(); }); });
  }
  if (temp) try {
    const actual = realpathSync(temp), parent = realpathSync(process.env.RUNNER_TEMP);
    check(dirname(actual) === parent && actual.startsWith(resolve(parent, 'jax-webgpu-')), 'CONTAINMENT');
    rmSync(actual, { recursive: true, force: true }); cleanup.temp = true;
  } catch {}
}
if (code === 'PASS' && !Object.values(cleanup).every(Boolean)) code = 'CLEANUP';
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'phase=' + phase + '\ncode=' + code + '\n');
if (code !== 'PASS') process.exitCode = 1;
