import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { versionDataViewerAssets } from './version-dataviewer-assets.mjs';
import { sendLocalText } from './local-static-host.mjs';

const sha = b => createHash('sha256').update(b).digest('hex');
const check = (ok, code) => { if (!ok) throw Error(code); };
let phase = 'HOST', code = 'FAILED', browser, server, temp, timer, origin;
const cleanup = { browser: false, server: false, temp: false };
try {
  const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
  check(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted'
    && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' && process.env.GITHUB_REF === 'refs/heads/main'
    && process.env.GITHUB_EVENT_NAME === 'workflow_dispatch' && process.env.GITHUB_RUN_ATTEMPT === '1'
    && process.env.GITHUB_WORKFLOW_REF === 'wowo515151/crystal-developer/.github/workflows/default-solver-registry-browser.yml@refs/heads/main'
    && /^[0-9a-f]{40}$/.test(expected) && expected === process.env.GITHUB_SHA
    && /^[0-9a-f-]{36}$/.test(probe) && process.version === 'v24.22.3'
    && process.env.ImageVersion === '20261129.29.1' && !process.env.NODE_OPTIONS && !process.env.NODE_PATH, 'IDENTITY');
  const chrome = '/opt/google/chrome/google-chrome';
  check(execFileSync(chrome, ['--version'], { encoding: 'utf8', timeout: 15000 }).trim()
    === 'Google Chrome 158.0.8127.88', 'BROWSER_VERSION');
  phase = 'SOURCE';
  const profile = JSON.parse(readFileSync('solver-pipeline/hosted-default-solver-registry/profile-v2.json', 'utf8'));
  check(profile.version === 2 && profile.files.length > 70 && profile.files.length <= 100, 'PROFILE');
  const paths = new Set(profile.files.map(f => f.path));
  check(paths.size === profile.files.length, 'PROFILE');
  const parent = realpathSync(process.env.RUNNER_TEMP);
  temp = mkdtempSync(join(parent, 'default-registry-'));
  const site = join(temp, 'site'), routes = new Map();
  mkdirSync(site);
  for (const file of profile.files) {
    check(/^(scripts|packages|dataviewer|apps|solver-pipeline)\/[A-Za-z0-9_./-]+$/.test(file.path)
      && file.path.split('/').every(p => p && p !== '.' && p !== '..'), 'PATH');
    const bytes = readFileSync(file.path); check(sha(bytes) === file.sha256, 'SOURCE_PIN');
    // The normal site copies DataViewer source, then versions its relative module imports.
    // Deliberately do not publish the separate packages tree or any solver runtime.
    if (file.path.startsWith('dataviewer/') || file.path === 'apps/web/owned-workbench/hosted-default-solver-registry.mjs') {
      const destination = join(site, file.path); mkdirSync(dirname(destination), { recursive: true });
      writeFileSync(destination, bytes, { flag: 'wx' }); routes.set('/' + file.path, destination);
    }
  }
  versionDataViewerAssets(join(site, 'dataviewer'), expected);
  phase = 'BROWSER';
  const nonce = sha(Buffer.from(temp + ':' + process.env.GITHUB_RUN_ID));
  let accept, reject;
  const outcome = new Promise((a, b) => { accept = a; reject = b; }); void outcome.catch(() => {});
  const policy = "default-src 'self'; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
  server = createServer(async (request, response) => {
    if (request.headers.host !== new URL(origin).host) { response.writeHead(403).end(); return; }
    const url = new URL(request.url, origin);
    if (request.method === 'GET' && request.url === '/?nonce=' + nonce) {
      sendLocalText(response, '<!doctype html><meta charset="utf-8"><script type="module" src="/apps/web/owned-workbench/hosted-default-solver-registry.mjs"></script>',
        'text/html; charset=utf-8', 200, policy); return;
    }
    if (request.method === 'GET' && (!url.search || url.search === '?v=' + expected) && routes.has(url.pathname)
      && /\.(?:mjs|js)$/.test(url.pathname)) {
      sendLocalText(response, readFileSync(routes.get(url.pathname)), 'text/javascript; charset=utf-8', 200, policy); return;
    }
    if (request.method === 'POST' && request.url === '/__registry_result') {
      if (request.headers.origin !== origin || request.headers['x-probe-nonce'] !== nonce) { response.writeHead(403).end(); return; }
      try {
        const chunks = []; let size = 0;
        for await (const chunk of request) { size += chunk.length; check(size <= 128, 'REPORT'); chunks.push(chunk); }
        const r = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        check(['IMPORT','DEFAULT','OPT_IN','PASS'].includes(r.code), 'REPORT');
        response.writeHead(200).end(); accept(r.code);
      } catch { response.writeHead(400).end(); reject(Error('REPORT')); }
      return;
    }
    response.writeHead(404).end();
  });
  await new Promise((a, b) => { server.once('error', b); server.listen(0, '127.0.0.1', a); });
  origin = 'http://127.0.0.1:' + server.address().port;
  browser = spawn(chrome, ['--headless','--no-first-run','--no-default-browser-check','--disable-background-networking',
    '--disable-component-update','--disable-sync','--disable-extensions', '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--user-data-dir=' + join(temp, 'chrome'), origin + '/?nonce=' + nonce], { detached: true, stdio: 'ignore',
    env: { PATH: process.env.PATH, HOME: temp, TMPDIR: temp, LANG: 'C.UTF-8' } });
  browser.once('error', () => reject(Error('BROWSER_SPAWN')));
  browser.once('exit', () => reject(Error('BROWSER_EXIT')));
  timer = setTimeout(() => reject(Error('BROWSER_TIMEOUT')), 30000);
  code = await outcome;
} catch (error) {
  code = ['IDENTITY','BROWSER_VERSION','PROFILE','PATH','SOURCE_PIN','REPORT','BROWSER_SPAWN','BROWSER_EXIT','BROWSER_TIMEOUT']
    .includes(error?.message) ? error.message : 'OTHER';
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
    check(dirname(actual) === parent && actual.startsWith(resolve(parent, 'default-registry-')), 'CONTAINMENT');
    rmSync(actual, { recursive: true, force: true }); cleanup.temp = true;
  } catch {}
}
if (code === 'PASS' && !Object.values(cleanup).every(Boolean)) code = 'CLEANUP';
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `phase=${phase}\ncode=${code}\n`);
if (code !== 'PASS') process.exitCode = 1;
