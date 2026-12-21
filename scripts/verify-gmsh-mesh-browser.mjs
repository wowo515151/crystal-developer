import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { readHostedGmshPackage } from './inspect-gmsh-package.mjs';
import { rewriteOwnedModule } from './build-owned-workbench.mjs';
import { sendLocalText } from './local-static-host.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const check = (ok, code) => { if (!ok) throw Error(code); };
const profilePath = 'solver-pipeline/gmsh-mesh-reference/profile.json';
const assets = [
  ['package/dist/gmsh-core.mjs', 'gmsh-core.mjs', 345243, '4d7e121cea2067a4533ff6108f6f6a9b5a13219d4ac05b67d8c26197456d4c72'],
  ['package/dist/gmsh-core.wasm', 'gmsh-core.wasm', 41465841, '2fb8be9b3a99000df2a28ce671f3b45f998e1d462ff6e617cfdc165eb61cb14a'],
  ['package/dist/gmsh-descriptor.mjs', 'gmsh-descriptor.mjs', 301611, '23aadc073a207cb6f97f631a6123a26f5379bea63af9ada0f2e02a0927703a05'],
  ['package/dist/gmsh.mjs', 'gmsh.mjs', 514, '5b23a7f238b091ce328d2adbbf862f728fbb54d06cc0b9b5929c7b3eb8e60099'],
  ['package/dist/runtime.mjs', 'runtime.mjs', 12854, '1b8f9edaf63f1440d6d1d0e048c382488faae96dd886ce7e60b09e68a5a12a06'],
];
const prefix = 'assets/solvers/gmsh-0.4.0/';
const chrome = '/opt/google/chrome/google-chrome';
let phase = 'HOST', code = 'FAILED', browser, server, temp, timer, origin;
const cleanup = { browserExitObserved: false, serverClosed: false, tempRemoved: false };
try {
  const expected = process.env.EXPECTED_SHA ?? '';
  check(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted'
    && process.env.RUNNER_OS === 'Linux' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer'
    && process.env.GITHUB_REF === 'refs/heads/main' && process.env.GITHUB_RUN_ATTEMPT === '1'
    && /^[0-9a-f]{40}$/.test(expected) && process.env.GITHUB_SHA === expected
    && process.env.GITHUB_EVENT_NAME === 'workflow_dispatch'
    && process.env.GITHUB_WORKFLOW_REF === 'wowo515151/crystal-developer/.github/workflows/gmsh-mesh-browser.yml@refs/heads/main'
    && process.version === 'v24.22.3' && process.env.ImageVersion === '20261129.29.1'
    && process.env.GITHUB_OUTPUT && !process.env.NODE_OPTIONS && !process.env.NODE_PATH, 'IDENTITY');
  check(execFileSync(chrome, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim()
    === 'Google Chrome 158.0.8127.88', 'BROWSER_VERSION');
  phase = 'SOURCE';
  const profile = JSON.parse(readFileSync(profilePath, 'utf8')), routes = new Map();
  check(profile.version === 1 && profile.files.length > 10 && profile.files.length <= 100, 'PROFILE');
  const allowed = new Set(profile.files.map(f => f.path));
  check(allowed.size === profile.files.length, 'PROFILE');
  for (const [, name] of assets) allowed.add(prefix + name);
  for (const file of profile.files) {
    check(/^(scripts|packages|dataviewer|solver-pipeline)\/[A-Za-z0-9_./-]+$/.test(file.path)
      && file.path.split('/').every(p => p && p !== '.' && p !== '..'), 'PATH');
    const bytes = readFileSync(file.path);
    check(sha(bytes) === file.sha256, 'SOURCE_PIN');
    if (file.path.startsWith('dataviewer/') || file.path.startsWith('packages/')
      || file.path === 'solver-pipeline/gmsh-mesh-reference/browser-fixture.mjs') {
      const source = bytes.toString('utf8');
      const body = rewriteOwnedModule(file.path.endsWith('.ts') ? stripTypeScriptTypes(source, { mode: 'strip' }) : source,
        file.path, allowed);
      routes.set('/' + (file.path.endsWith('.ts') ? file.path.slice(0, -3) + '.js' : file.path), Buffer.from(body));
    }
  }
  phase = 'PACKAGE';
  const members = await readHostedGmshPackage();
  for (const [member, name, size, pin] of assets) {
    const bytes = members.get(member);
    check(bytes?.length === size && sha(bytes) === pin, 'ASSET_PIN');
    routes.set('/' + prefix + name, bytes);
  }
  const license = members.get('package/LICENSE');
  check(license?.length === 19320 && sha(license) === '356b9f15d801a21ea41e853996c9a822ff5e8564bced4173c09fa2ba092b1c31', 'LICENSE_PIN');
  phase = 'BROWSER';
  const parent = realpathSync(process.env.RUNNER_TEMP);
  temp = mkdtempSync(join(parent, 'gmsh-mesh-'));
  const nonce = sha(Buffer.from(temp + ':' + process.env.GITHUB_RUN_ID));
  let accept, reject;
  const outcome = new Promise((a, b) => { accept = a; reject = b; }); void outcome.catch(() => {});
  const policy = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
  server = createServer(async (req, res) => {
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    if (req.headers.host !== new URL(origin).host) { res.writeHead(403).end(); return; }
    if (req.method === 'GET' && req.url === '/?nonce=' + nonce) {
      sendLocalText(res, '<!doctype html><meta charset="utf-8"><script type="module" src="/solver-pipeline/gmsh-mesh-reference/browser-fixture.mjs"></script>', 'text/html; charset=utf-8', 200, policy); return;
    }
    if (req.method === 'GET' && routes.has(req.url)) {
      sendLocalText(res, routes.get(req.url), req.url.endsWith('.wasm') ? 'application/wasm' : 'text/javascript; charset=utf-8', 200, policy); return;
    }
    if (req.method !== 'POST' || req.url !== '/result' || req.headers.origin !== origin
      || req.headers['x-probe-nonce'] !== nonce) { res.writeHead(403).end(); return; }
    try {
      let size = 0; const chunks = [];
      for await (const chunk of req) { size += chunk.length; check(size <= 1024, 'REPORT'); chunks.push(chunk); }
      const r = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if (r.ok !== true) {
        const c = typeof r.code === 'string' && /^(WAIT|MESH|RUNTIME|ISOLATION|REGISTRY|INVALID|BINDING|LEASE|REUSE|GMSH_BINDING|GMSH_MESH|GMSH_RESULT|GMSH_HOST_UNAVAILABLE|GMSH_(IMPORT|INIT|OPTIONS|GEOMETRY)(_(EVAL|WASM|WORKER|CONNECT|OTHER))?|UNCLASSIFIED)$/.test(r.code) ? r.code : 'UNCLASSIFIED';
        reject(Error('FIXTURE_' + c)); res.writeHead(200).end(); return;
      }
      check(r.created === 4 && r.started === 4 && r.checked === 3 && r.cancelled === 1
        && r.shared === true && r.allocated === true, 'REPORT');
      res.writeHead(200).end(); accept();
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
  timer = setTimeout(() => reject(Error('BROWSER_TIMEOUT')), 180000);
  await outcome; code = 'PASS';
} catch (error) {
  const allowed = /^(IDENTITY|BROWSER_VERSION|PROFILE|PATH|SOURCE_PIN|ASSET_PIN|LICENSE_PIN|BROWSER_SPAWN|BROWSER_EXIT|BROWSER_TIMEOUT|REPORT|FIXTURE_[A-Z_]{1,40})$/;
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
    check(dirname(actual) === parent && actual.startsWith(resolve(parent, 'gmsh-mesh-')), 'CONTAINMENT');
    rmSync(actual, { recursive: true, force: true }); cleanup.tempRemoved = true;
  } catch {}
}
if (code === 'PASS' && !Object.values(cleanup).every(Boolean)) code = 'CLEANUP';
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `phase=${phase}\ncode=${code}\n`);
if (code !== 'PASS') process.exitCode = 1;
