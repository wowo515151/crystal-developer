import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { stripTypeScriptTypes } from 'node:module';
import { sendLocalText } from './local-static-host.mjs';

const check = (ok, code) => { if (!ok) throw Error(code); };
const hash = (kind, b) => createHash(kind).update(b).digest('hex');
const commit = 'b76a69ac4e582d4ddff7e1be30548b34f62f905c';
const assets = [['lazy.mjs',34994,'3d93de97bd92498ef9981b7ca6edadf0ab03f2e4'],
  ['highs.mt.mjs',3833763,'bcb6fe9fa6ee70d6dcd3ea5d4897ae9f5303f3ff']];
async function readAsset([name, size, pin]) {
  const r = await fetch(`https://raw.githubusercontent.com/the-aiway/highs-wasm/${commit}/dist/${name}`,
    { redirect:'error', credentials:'omit', signal:AbortSignal.timeout(30000) });
  check(r.status === 200 && r.body, 'ASSET');
  const reader = r.body.getReader(), chunks = []; let n = 0;
  try { for (;;) { const {value,done} = await reader.read(); if (done) break;
    n += value.length; check(n <= size, 'ASSET'); chunks.push(Buffer.from(value)); } }
  finally { await reader.cancel().catch(() => {}); }
  const bytes = Buffer.concat(chunks);
  check(n === size && hash('sha1', Buffer.concat([Buffer.from(`blob ${size}\0`), bytes])) === pin, 'ASSET');
  return bytes;
}
let phase = 'IDENTITY', code = 'FAILED', report, server, browser, temp, timer, origin;
const cleanup = { browser:false, server:false, temp:false };
try {
  const expected = process.env.EXPECTED_SHA ?? '', chrome = '/opt/google/chrome/google-chrome';
  check(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted'
    && process.env.RUNNER_OS === 'Linux' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer'
    && process.env.GITHUB_REF === 'refs/heads/main' && process.env.GITHUB_EVENT_NAME === 'workflow_dispatch'
    && process.env.GITHUB_RUN_ATTEMPT === '1' && process.env.GITHUB_WORKFLOW_REF ===
    'wowo515151/crystal-developer/.github/workflows/highs-wasm-mt-browser.yml@refs/heads/main'
    && /^[a-f0-9]{40}$/.test(expected) && expected === process.env.GITHUB_SHA
    && process.version === 'v24.22.3' && process.env.ImageVersion === '20261129.29.1'
    && !process.env.NODE_OPTIONS && !process.env.NODE_PATH, 'IDENTITY');
  check(execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim() === expected
    && execFileSync(chrome,['--version'],{encoding:'utf8',timeout:15000}).trim() === 'Google Chrome 158.0.8127.88', 'IDENTITY');
  phase = 'SOURCE';
  const profile = JSON.parse(readFileSync('solver-pipeline/highs-wasm-mt-reference/profile.json','utf8'));
  check(profile.version === 1 && profile.files.length > 70 && profile.files.length <= 100, 'PROFILE');
  const routes = new Map();
  for (const f of profile.files) {
    check(/^(scripts|packages|dataviewer|solver-pipeline)\/[A-Za-z0-9_./-]+$/.test(f.path)
      && f.path.split('/').every(p => p && p !== '.' && p !== '..'), 'PROFILE');
    const bytes = readFileSync(f.path); check(hash('sha256',bytes) === f.sha256, 'SOURCE_PIN');
    if (f.path.startsWith('dataviewer/solvers/') || f.path === 'packages/runner/src/scheduler.ts'
      || f.path === 'solver-pipeline/highs-wasm-mt-reference/browser-fixture.mjs') {
      routes.set('/' + f.path, f.path.endsWith('.ts')
        ? Buffer.from(stripTypeScriptTypes(bytes.toString('utf8'),{mode:'strip'})) : bytes);
    }
  }
  phase = 'ASSETS';
  for (const [i, bytes] of (await Promise.all(assets.map(readAsset))).entries())
    routes.set('/dataviewer/solvers/adapters/highs-mt-runtime/' + assets[i][0], bytes);
  phase = 'BROWSER';
  temp = mkdtempSync(join(realpathSync(process.env.RUNNER_TEMP),'highs-mt-'));
  const nonce = hash('sha256',Buffer.from(temp + process.env.GITHUB_RUN_ID));
  let accept, reject;
  const outcome = new Promise((a,b) => { accept=a; reject=b; }); void outcome.catch(() => {});
  const policy = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
  server = createServer(async (req,res) => {
    res.setHeader('Cross-Origin-Opener-Policy','same-origin');
    res.setHeader('Cross-Origin-Embedder-Policy','require-corp');
    res.setHeader('Cross-Origin-Resource-Policy','same-origin');
    if (req.headers.host !== new URL(origin).host) { res.writeHead(403).end(); return; }
    if (req.method === 'GET' && req.url === '/?nonce=' + nonce) {
      sendLocalText(res,'<!doctype html><meta charset="utf-8"><script type="module" src="/solver-pipeline/highs-wasm-mt-reference/browser-fixture.mjs"></script>', 'text/html; charset=utf-8',200,policy); return;
    }
    if (req.method === 'GET' && routes.has(req.url)) {
      sendLocalText(res,routes.get(req.url),'text/javascript; charset=utf-8',200,policy); return;
    }
    if (req.method !== 'POST' || req.url !== '/result' || req.headers.origin !== origin
      || req.headers['x-probe-nonce'] !== nonce) { res.writeHead(403).end(); return; }
    try {
      const chunks=[]; let size=0;
      for await (const chunk of req) { size += chunk.length; check(size <= 1024,'REPORT'); chunks.push(chunk); }
      const r=JSON.parse(Buffer.concat(chunks).toString('utf8'));
      const allowed = ['PASS','REGISTRY','CERTIFICATE','SOLVE','RESULT','INVALID','HMT_BIND','HMT_ISOLATION',
        'HMT_ASSET','HMT_IMPORT','HMT_INIT','HMT_SOLVE','HMT_RESULT','HMT_RELEASE','HMT_HOST_UNAVAILABLE'];
      check(allowed.includes(r.code) && [r.checked,r.workers,r.messages].every(n => Number.isSafeInteger(n) && n >= 0 && n <= 1000),'REPORT');
      if (r.code === 'PASS') check(r.checked === 2 && r.workers >= 2 && r.messages >= 2,'REPORT');
      res.writeHead(200).end(); accept(r);
    } catch { res.writeHead(400).end(); reject(Error('REPORT')); }
  });
  await new Promise((a,b) => { server.once('error',b); server.listen(0,'127.0.0.1',a); });
  origin = 'http://127.0.0.1:' + server.address().port;
  browser = spawn(chrome,['--headless','--no-first-run','--no-default-browser-check','--disable-background-networking',
    '--disable-component-update','--disable-sync','--disable-extensions','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--user-data-dir=' + join(temp,'chrome'),origin + '/?nonce=' + nonce],
  {detached:true,stdio:'ignore',env:{PATH:process.env.PATH,HOME:temp,TMPDIR:temp,LANG:'C.UTF-8'}});
  browser.once('error',() => reject(Error('BROWSER'))); browser.once('exit',() => reject(Error('BROWSER')));
  timer=setTimeout(() => reject(Error('TIMEOUT')),90000);
  report=await outcome; code=report.code === 'PASS' ? 'PASS' : report.code;
} catch (e) {
  code=['IDENTITY','PROFILE','SOURCE_PIN','ASSET','BROWSER','TIMEOUT','REPORT'].includes(e?.message) ? e.message : 'UNCLASSIFIED';
} finally {
  clearTimeout(timer);
  if (browser?.pid) {
    try { process.kill(-browser.pid,'SIGKILL'); } catch {}
    if (browser.exitCode === null && browser.signalCode === null)
      await new Promise(done => { const t=setTimeout(done,2000); browser.once('exit',() => {clearTimeout(t); done();}); });
    cleanup.browser=browser.exitCode !== null || browser.signalCode !== null;
  }
  if (server?.listening) { server.closeAllConnections(); await new Promise(done => server.close(() => {cleanup.server=true; done();})); }
  if (temp) try {
    const actual=realpathSync(temp), parent=realpathSync(process.env.RUNNER_TEMP);
    check(dirname(actual) === parent && actual.startsWith(resolve(parent,'highs-mt-')),'CONTAINMENT');
    rmSync(actual,{recursive:true,force:true}); cleanup.temp=true;
  } catch {}
}
if (code === 'PASS' && !Object.values(cleanup).every(Boolean)) code='CLEANUP';
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT,
  `phase=${phase}\ncode=${code}\nchecked=${report?.checked ?? 0}\nworkers=${report?.workers ?? 0}\nmessages=${report?.messages ?? 0}\n`);
if (code !== 'PASS') process.exitCode=1;
