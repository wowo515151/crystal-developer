import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { rewriteOwnedModule } from './build-owned-workbench.mjs';
import { sendLocalText } from './local-static-host.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const check = (ok, code) => { if (!ok) throw Error(code); };
const upstream = 'https://raw.githubusercontent.com/gpujs/gpu.js/95c1d6922e8f14f1a9693193c9efe69cfd58dd48/';
const assets = [
  ['LICENSE', 1072, '80c99b25ca870d3524d594007bdccbbd9816cbfb'],
  ['dist/gpu-browser.min.js', 640175, '2d3f0ab784b8c667cab83854bd480a6ea950125d'],
];
async function asset([path, size, pin]) {
  const response = await fetch(upstream + path, { redirect: 'error', credentials: 'omit', signal: AbortSignal.timeout(30000) });
  check(response.status === 200 && response.body, 'ASSET_HTTP');
  const reader = response.body.getReader(), chunks = [];
  let length = 0;
  try { for (;;) {
    const { value, done } = await reader.read(); if (done) break;
    length += value.length; check(length <= size, 'ASSET_SIZE'); chunks.push(Buffer.from(value));
  } } finally { await reader.cancel().catch(() => {}); }
  const bytes = Buffer.concat(chunks);
  const blob = createHash('sha1').update('blob ' + length + '\0').update(bytes).digest('hex');
  check(length === size && blob === pin, 'ASSET_PIN');
  return bytes;
}

let phase = 'HOST', code = 'FAILED', browser, server, temp, timer, origin, report;
const cleanup = { browser: false, server: false, temp: false };
try {
  const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
  check(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted'
    && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' && process.env.GITHUB_REF === 'refs/heads/main'
    && process.env.GITHUB_EVENT_NAME === 'workflow_dispatch' && process.env.GITHUB_RUN_ATTEMPT === '1'
    && process.env.GITHUB_WORKFLOW_REF === 'wowo515151/crystal-developer/.github/workflows/gpujs-matmul-browser.yml@refs/heads/main'
    && /^[0-9a-f]{40}$/.test(expected) && expected === process.env.GITHUB_SHA
    && /^[0-9a-f-]{36}$/.test(probe) && process.version === 'v24.22.3'
    && process.env.ImageVersion === '20261129.29.1' && !process.env.NODE_OPTIONS && !process.env.NODE_PATH, 'IDENTITY');
  const chrome = '/opt/google/chrome/google-chrome';
  check(execFileSync(chrome, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim()
    === 'Google Chrome 158.0.8127.88', 'BROWSER_VERSION');
  phase = 'SOURCE';
  const profile = JSON.parse(readFileSync('solver-pipeline/hosted-gpujs-matmul/profile-v5.json', 'utf8'));
  check(profile.version === 5 && profile.files.length > 70 && profile.files.length <= 100, 'PROFILE');
  const allowed = new Set(profile.files.map(f => f.path)), routes = new Map();
  check(allowed.size === profile.files.length, 'PROFILE');
  for (const file of profile.files) {
    check(/^(scripts|packages|dataviewer|apps|solver-pipeline)\/[A-Za-z0-9_./-]+$/.test(file.path)
      && file.path.split('/').every(p => p && p !== '.' && p !== '..'), 'PATH');
    const bytes = readFileSync(file.path); check(sha(bytes) === file.sha256, 'SOURCE_PIN');
    if (file.path.startsWith('dataviewer/') || file.path.startsWith('packages/')
      || file.path === 'apps/web/owned-workbench/hosted-gpujs-matmul.mjs') {
      const text = bytes.toString('utf8');
      const body = /\.(?:mjs|js|ts)$/.test(file.path)
        ? rewriteOwnedModule(file.path.endsWith('.ts') ? stripTypeScriptTypes(text, { mode: 'strip' }) : text, file.path, allowed)
        : text;
      routes.set('/' + (file.path.endsWith('.ts') ? file.path.slice(0, -3) + '.js' : file.path), Buffer.from(body));
    }
  }
  phase = 'ASSETS';
  const [, bundle] = await Promise.all(assets.map(asset));
  routes.set('/dataviewer/solvers/adapters/gpujs-runtime/gpu-browser.min.js', bundle);

  phase = 'BROWSER';
  const parent = realpathSync(process.env.RUNNER_TEMP);
  temp = mkdtempSync(join(parent, 'gpujs-matmul-'));
  const nonce = sha(Buffer.from(temp + ':' + process.env.GITHUB_RUN_ID));
  let accept, reject;
  const outcome = new Promise((a, b) => { accept = a; reject = b; }); void outcome.catch(() => {});
  const policy = "default-src 'self'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'self'";
  server = createServer(async (request, response) => {
    if (request.headers.host !== new URL(origin).host) { response.writeHead(403).end(); return; }
    if (request.method === 'GET' && request.url === '/?nonce=' + nonce) {
      sendLocalText(response, '<!doctype html><meta charset="utf-8"><script type="module" src="/apps/web/owned-workbench/hosted-gpujs-matmul.mjs"></script>',
        'text/html; charset=utf-8', 200, policy); return;
    }
    const url = new URL(request.url, origin);
    const pageQuery = url.pathname === '/dataviewer/solvers/index.html'
      && /^\?solver=gpujs-webgpu-matmul(?:&optIn=gpujs-webgpu)?$/.test(url.search);
    if (request.method === 'GET' && (!url.search || pageQuery) && routes.has(url.pathname)) {
      const type = url.pathname.endsWith('.html') ? 'text/html; charset=utf-8'
        : url.pathname.endsWith('.css') ? 'text/css; charset=utf-8'
        : url.pathname.endsWith('.wasm') ? 'application/wasm' : 'text/javascript; charset=utf-8';
      sendLocalText(response, routes.get(url.pathname), type, 200, policy); return;
    }
    if (request.method === 'POST' && request.url === '/__gpujs_result') {
      if (request.headers.origin !== origin || request.headers['x-probe-nonce'] !== nonce) { response.writeHead(403).end(); return; }
      try {
        const chunks = []; let size = 0;
        for await (const chunk of request) { size += chunk.length; check(size <= 512, 'REPORT'); chunks.push(chunk); }
        const r = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        const codes = ['PASS','REGISTRY','PAGE','REFERENCE','BINDING','INVALID','CANCEL','GPUJS_UNAVAILABLE','GPUJS_INPUT',
          'GPUJS_RUNTIME','GPUJS_FALLBACK','GPUJS_RESULT','GPUJS_REFERENCE','GPUJS_COMPUTE','GPUJS_CLEANUP','OTHER'];
        check(codes.includes(r.code), 'REPORT');
        response.writeHead(200).end(); accept(r);
      } catch { response.writeHead(400).end(); reject(Error('REPORT')); }
      return;
    }
    response.writeHead(404).end();
  });
  await new Promise((a, b) => { server.once('error', b); server.listen(0, '127.0.0.1', a); });
  origin = 'http://127.0.0.1:' + server.address().port;
  browser = spawn(chrome, ['--headless', '--no-first-run', '--no-default-browser-check', '--disable-background-networking',
    '--disable-component-update', '--disable-sync', '--disable-extensions',
    '--enable-unsafe-swiftshader', '--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1', '--user-data-dir=' + join(temp, 'chrome'),
    origin + '/?nonce=' + nonce], { detached: true, stdio: ['ignore','ignore','ignore'],
    env: { PATH: process.env.PATH, HOME: temp, TMPDIR: temp, LANG: 'C.UTF-8' } });
  browser.once('error', () => reject(Error('BROWSER_SPAWN')));
  browser.once('exit', () => reject(Error('BROWSER_EXIT')));
  timer = setTimeout(() => reject(Error('BROWSER_TIMEOUT')), 90000);
  report = await outcome; code = report.code;
} catch (error) {
  const codes = ['IDENTITY','BROWSER_VERSION','PROFILE','PATH','SOURCE_PIN','ASSET_HTTP','ASSET_SIZE','ASSET_PIN',
    'REPORT','BROWSER_SPAWN','BROWSER_EXIT','BROWSER_TIMEOUT'];
  code = codes.includes(error?.message) ? error.message : 'OTHER';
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
    check(dirname(actual) === parent && actual.startsWith(resolve(parent, 'gpujs-matmul-')), 'CONTAINMENT');
    rmSync(actual, { recursive: true, force: true }); cleanup.temp = true;
  } catch {}
}
if (code === 'PASS' && !Object.values(cleanup).every(Boolean)) code = 'CLEANUP';
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `phase=${phase}\ncode=${code}\n`);
if (code !== 'PASS') process.exitCode = 1;
