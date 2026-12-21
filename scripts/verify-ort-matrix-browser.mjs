import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { rewriteOwnedModule } from './build-owned-workbench.mjs';
import { readOrtRuntime } from './ort-web-runtime-assets.mjs';
import { sendLocalText } from './local-static-host.mjs';
import { ORT_CODES } from '../dataviewer/solvers/adapters/ort-matrix-contract.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const check = (ok, code) => { if (!ok) throw Error(code); };
const chrome = '/opt/google/chrome/google-chrome';
let phase = 'HOST', code = 'UNCLASSIFIED', browser, server, temp, timer, origin, result;
const cleanup = { browser: false, server: false, temp: false };
try {
  const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
  check(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted'
    && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' && process.env.GITHUB_REF === 'refs/heads/main'
    && process.env.GITHUB_EVENT_NAME === 'workflow_dispatch' && process.env.GITHUB_RUN_ATTEMPT === '1'
    && process.env.GITHUB_WORKFLOW_REF === 'wowo515151/crystal-developer/.github/workflows/ort-matrix-browser.yml@refs/heads/main'
    && /^[0-9a-f]{40}$/.test(expected) && expected === process.env.GITHUB_SHA
    && /^[0-9a-f-]{36}$/.test(probe) && process.version === 'v24.22.3'
    && process.env.ImageVersion === '20261129.29.1' && !process.env.NODE_OPTIONS && !process.env.NODE_PATH, 'IDENTITY');
  check(execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim() === expected
    && execFileSync(chrome, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim() === 'Google Chrome 158.0.8127.88', 'IDENTITY');
  phase = 'SOURCE';
  const profile = JSON.parse(readFileSync('solver-pipeline/ort-matrix-reference/profile.json', 'utf8'));
  check(profile.version === 1 && profile.files.length > 70 && profile.files.length <= 100, 'PROFILE');
  const prefix = 'dataviewer/solvers/adapters/ort-runtime/';
  const assetNames = ['ort.wasm.min.mjs', 'ort.webgpu.min.mjs', 'ort-wasm-simd-threaded.mjs',
    'ort-wasm-simd-threaded.wasm', 'ort-wasm-simd-threaded.jsep.mjs', 'ort-wasm-simd-threaded.jsep.wasm'];
  const allowed = new Set([...profile.files.map(f => f.path), ...assetNames.map(n => prefix + n)]);
  check(allowed.size === profile.files.length + assetNames.length, 'PROFILE');
  const routes = new Map();
  for (const f of profile.files) {
    check(/^(scripts|packages|dataviewer|solver-pipeline)\/[A-Za-z0-9_./-]+$/.test(f.path)
      && f.path.split('/').every(p => p && p !== '.' && p !== '..'), 'PATH');
    const bytes = readFileSync(f.path); check(sha(bytes) === f.sha256, 'SOURCE_PIN');
    if (f.path.startsWith('dataviewer/') || f.path.startsWith('packages/')
      || (f.path.startsWith('solver-pipeline/ort-matrix-reference/') && f.path.endsWith('.mjs'))) {
      const source = bytes.toString('utf8');
      const body = rewriteOwnedModule(f.path.endsWith('.ts') ? stripTypeScriptTypes(source, { mode: 'strip' }) : source,
        f.path, allowed);
      routes.set('/' + (f.path.endsWith('.ts') ? f.path.slice(0, -3) + '.js' : f.path), Buffer.from(body));
    }
  }
  phase = 'ASSETS';
  const assets = await readOrtRuntime();
  for (const [name, bytes] of assets) routes.set('/' + prefix + name, bytes);
  phase = 'BROWSER';
  const parent = realpathSync(process.env.RUNNER_TEMP);
  temp = mkdtempSync(join(parent, 'ort-matrix-'));
  const nonce = sha(Buffer.from(temp + ':' + process.env.GITHUB_RUN_ID));
  let accept, reject;
  const outcome = new Promise((a, b) => { accept = a; reject = b; }); void outcome.catch(() => {});
  const policy = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
  server = createServer(async (req, res) => {
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    if (req.headers.host !== new URL(origin).host) { res.writeHead(403).end(); return; }
    if (req.method === 'GET' && req.url === '/?nonce=' + nonce) {
      sendLocalText(res, '<!doctype html><meta charset="utf-8"><script type="module" src="/solver-pipeline/ort-matrix-reference/browser-fixture.mjs"></script>', 'text/html; charset=utf-8', 200, policy); return;
    }
    if (req.method === 'GET' && routes.has(req.url)) {
      sendLocalText(res, routes.get(req.url), req.url.endsWith('.wasm') ? 'application/wasm' : 'text/javascript; charset=utf-8', 200, policy); return;
    }
    if (req.method !== 'POST' || req.url !== '/result' || req.headers.origin !== origin
      || req.headers['x-probe-nonce'] !== nonce) { res.writeHead(403).end(); return; }
    try {
      const chunks = []; let size = 0;
      for await (const chunk of req) { size += chunk.length; check(size <= 1024, 'REPORT'); chunks.push(chunk); }
      const r = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const validCode = c => c === 'PASS' || c === 'ORT_FIXTURE' || ORT_CODES.includes(c);
      check(r.registry === true && r.invalid === true && validCode(r.wasm) && validCode(r.webgpu), 'REPORT');
      for (const provider of ['wasm', 'webgpu']) if (r[provider] === 'PASS') {
        const e = r[provider + 'Evidence'];
        check(e && [e.workers, e.messages, e.dispatches].every(n => Number.isSafeInteger(n) && n >= 0 && n <= 1000)
          && (provider === 'wasm' ? e.workers > 0 && e.messages > 0 : e.dispatches > 0), 'REPORT');
      }
      res.writeHead(200).end(); accept(r);
    } catch { res.writeHead(400).end(); reject(Error('REPORT')); }
  });
  await new Promise((a, b) => { server.once('error', b); server.listen(0, '127.0.0.1', a); });
  origin = 'http://127.0.0.1:' + server.address().port;
  browser = spawn(chrome, ['--headless', '--enable-unsafe-swiftshader', '--enable-unsafe-webgpu', '--use-webgpu-adapter=swiftshader',
    '--no-first-run', '--no-default-browser-check', '--disable-background-networking', '--disable-component-update',
    '--disable-sync', '--disable-extensions', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--user-data-dir=' + join(temp, 'chrome'), origin + '/?nonce=' + nonce],
  { detached: true, stdio: ['ignore', 'ignore', 'ignore'], env: { PATH: process.env.PATH, HOME: temp, TMPDIR: temp, LANG: 'C.UTF-8' } });
  browser.once('error', () => reject(Error('SPAWN')));
  browser.once('exit', () => reject(Error('EXIT')));
  timer = setTimeout(() => reject(Error('TIMEOUT')), 120000);
  result = await outcome; code = result.wasm === 'PASS' && result.webgpu === 'PASS' ? 'PASS' : 'CAPABILITY_FAILED';
} catch (e) {
  code = ['IDENTITY', 'PROFILE', 'PATH', 'SOURCE_PIN', 'ORT_ASSET', 'REPORT', 'SPAWN', 'EXIT', 'TIMEOUT'].includes(e?.message)
    ? e.message : 'UNCLASSIFIED';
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
    check(dirname(actual) === parent && actual.startsWith(resolve(parent, 'ort-matrix-')), 'CONTAINMENT');
    rmSync(actual, { recursive: true, force: true }); cleanup.temp = true;
  } catch {}
}
if (code === 'PASS' && !Object.values(cleanup).every(Boolean)) code = 'CLEANUP';
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT,
  `phase=${phase}\ncode=${code}\nwasm=${result?.wasm ?? 'NOT_RUN'}\nwebgpu=${result?.webgpu ?? 'NOT_RUN'}\n`);
if (code !== 'PASS') process.exitCode = 1;
