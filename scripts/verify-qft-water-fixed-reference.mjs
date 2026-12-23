import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import path from 'node:path';

const check = (ok, code) => { if (!ok) throw Error(code); };
const sha = b => createHash('sha256').update(b).digest('hex');
const blob = b => createHash('sha1').update('blob ' + b.length + '\0').update(b).digest('hex');
const env = process.env, profilePath = 'solver-pipeline/qft-water-fixed-reference/profile.json';
check(env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted' && env.RUNNER_OS === 'Linux' &&
  env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' && env.GITHUB_REF === 'refs/heads/main' &&
  env.GITHUB_EVENT_NAME === 'workflow_dispatch' && env.GITHUB_RUN_ATTEMPT === '1' &&
  env.GITHUB_WORKFLOW_REF === 'wowo515151/crystal-developer/.github/workflows/qft-water-fixed-reference.yml@refs/heads/main' &&
  env.HOSTED_EXECUTION_AUTHORIZED === 'true' && env.ImageVersion === '20261129.29.1' &&
  process.version === 'v24.22.3' && /^[0-9a-f]{40}$/.test(env.EXPECTED_SHA ?? '') && env.GITHUB_SHA === env.EXPECTED_SHA &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(env.PROBE_ID ?? '') &&
  !env.GITHUB_TOKEN && !env.GH_TOKEN, 'HOSTED_GATE');
check(execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim() === env.EXPECTED_SHA, 'HEAD');
const profileBytes = readFileSync(profilePath), profile = JSON.parse(profileBytes);
check(profile.version === 1 && profile.scope === 'fixed-water-reference-browser' &&
  profile.files.length === 7 && new Set(profile.files.map(f => f.path)).size === 7, 'PROFILE');
for (const f of profile.files) {
  const b = readFileSync(f.path);
  check(b.length === f.bytes && sha(b) === f.sha256 && blob(b) === f.gitBlob, 'SOURCE_PIN_' + f.path);
}
const chrome = '/opt/google/chrome/google-chrome';
check(execFileSync(chrome,['--version'],{encoding:'utf8',timeout:15000}).trim() === 'Google Chrome 158.0.8127.88', 'CHROME');
if (process.argv.includes('--preflight')) {
  console.log('QFT_WATER_PREFLIGHT=' + JSON.stringify({ sourceCommit:env.EXPECTED_SHA, profileSHA256:sha(profileBytes),
    node:process.version, image:env.ImageVersion, chrome:'158.0.8127.88', sourceFiles:profile.files.length }));
  process.exit(0);
}
const browserSources = [
  'scripts/qft-water-fixed-reference-fixture.mjs',
  'dataviewer/solvers/adapters/qft-rhf-sto3g-adapter.mjs',
  'dataviewer/solvers/adapters/qft-rhf-sto3g-contract.mjs',
  'dataviewer/solvers/adapters/qft-rhf-sto3g-worker.js'
];
const pinned = new Set(profile.files.map(f => f.path));
const routes = new Map();
for (const f of browserSources) {
  check(pinned.has(f), 'BROWSER_CLOSURE');
  const source = readFileSync(f,'utf8');
  routes.set('/' + f, { bytes: Buffer.from(f.endsWith('.ts') ? stripTypeScriptTypes(source,{mode:'strip'}) : source),
    type:'text/javascript; charset=utf-8' });
}
const stage = path.join(env.RUNNER_TEMP,'qft-water-fixed-reference');
const pin = JSON.parse(readFileSync('solver-pipeline/qft-rhf-sto3g-runtime.json','utf8'));
check(pinned.has('solver-pipeline/qft-rhf-sto3g-runtime.json') && pin.files.length === 12 &&
  pin.commit === 'c82e243ed7324d488d46ab55031cff3575680d55', 'RUNTIME_PIN');
const stageReal = realpathSync(stage), tempReal = realpathSync(env.RUNNER_TEMP);
check(path.dirname(stageReal) === tempReal && path.basename(stageReal) === 'qft-water-fixed-reference', 'STAGE_CONTAINMENT');
for (const f of [...pin.files, {path:'LICENSE',bytes:1065,blobSha:'6ed08fdffa53b7981b7335ebb30b7d644ba23f01'}]) {
  const b = readFileSync(path.join(stageReal,f.path));
  check(b.length === f.bytes && blob(b) === f.blobSha, 'STAGED_PIN');
  if (f.path !== 'LICENSE') routes.set('/assets/solvers/qft-' + pin.commit + '/' + f.path,
    {bytes:b,type:'text/javascript; charset=utf-8'});
}
const html = Buffer.from('<!doctype html><html><head><meta charset="utf-8"><title>Fixed water reference</title></head>' +
  '<body><script type="module" src="/scripts/qft-water-fixed-reference-fixture.mjs"></script></body></html>');
routes.set('/',{bytes:html,type:'text/html; charset=utf-8'});
const nonce = randomBytes(24).toString('hex');
let origin, accept, fail, browser, server, timer, result;
const cleanup = { browserExitObserved:false, groupSignal:null, serverClosed:false, tempRemoved:false, stageRemoved:false };
const temp = mkdtempSync(path.join(tempReal,'qft-water-browser-'));
try {
  const outcome = new Promise((resolve,reject) => { accept = resolve; fail = reject; });
  server = createServer(async (req,res) => {
    const workerUrl = '/dataviewer/solvers/adapters/qft-rhf-sto3g-worker.js?engine=' + pin.commit;
    const workerRoute = req.url === workerUrl ||
      req.url?.startsWith('/assets/solvers/qft-' + pin.commit + '/');
    const headers = { 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff',
      'Content-Security-Policy': workerRoute
        ? "default-src 'none'; script-src 'self'; connect-src 'none'; worker-src 'none'; object-src 'none'"
        : "default-src 'self'; script-src 'self'; worker-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'" };
    if (req.headers.host !== new URL(origin).host) { res.writeHead(400,headers); res.end(); return; }
    if (req.method === 'POST' && req.url === '/result') {
      if (req.headers.origin !== origin || req.headers['x-fixture-nonce'] !== nonce) { res.writeHead(403,headers); res.end(); return; }
      try {
        const chunks = []; let size = 0;
        for await (const chunk of req) { size += chunk.length; check(size <= 32768,'REPORT_SIZE'); chunks.push(chunk); }
        const report = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        res.writeHead(200,headers); res.end(); accept(report);
      } catch { res.writeHead(400,headers); res.end(); fail(Error('REPORT_PARSE')); }
      return;
    }
    const route = req.method === 'GET' && (req.url === '/?nonce=' + nonce ? routes.get('/') : routes.get(req.url === workerUrl ? '/dataviewer/solvers/adapters/qft-rhf-sto3g-worker.js' : req.url));
    if (!route) { res.writeHead(404,headers); res.end(); return; }
    res.writeHead(200,{...headers,'Content-Type':route.type}); res.end(route.bytes);
  });
  await new Promise((resolve,reject) => { server.once('error',reject); server.listen(0,'127.0.0.1',resolve); });
  origin = 'http://127.0.0.1:' + server.address().port;
  browser = spawn(chrome,['--headless','--no-first-run','--no-default-browser-check','--disable-background-networking',
    '--disable-component-update','--disable-sync','--disable-extensions',
    '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--user-data-dir=' + path.join(temp,'chrome'),
    origin + '/?nonce=' + nonce],{detached:true,stdio:['ignore','ignore','pipe']});
  let diagnostic = '';
  browser.stderr.on('data',b => { diagnostic = (diagnostic + b.toString()).slice(-4096); });
  browser.once('error',() => fail(Error('BROWSER_SPAWN')));
  browser.once('exit',code => fail(Error(/No usable sandbox|Failed to move to new namespace/i.test(diagnostic) ? 'BROWSER_SANDBOX_UNAVAILABLE' : 'BROWSER_EXIT_' + code)));
  timer = setTimeout(() => fail(Error('BROWSER_TIMEOUT')),90000);
  result = await outcome;
  console.log('WATER_OBSERVATION=' + JSON.stringify(result));
  check(result.ok === true && Number.isFinite(result.totalEh) &&
    Math.abs(result.totalEh - -74.9611711632) <= 2e-5 && result.converged === 1 &&
    result.electrons === 10 && result.basisFunctions === 7 &&
    Number.isFinite(result.electronicEh) && Number.isFinite(result.nuclearEh) &&
    Math.abs(result.totalEh - result.electronicEh - result.nuclearEh) <= 1e-8 &&
    result.structure?.data?.split('\n').slice(2).join('\n') === 'O 0.000000 0.000000 0.000000\nH 0.000000 0.000000 1.000000\nH 0.000000 1.000000 0.000000',
    'WATER_REFERENCE_' + String(result.reason ?? 'INVALID').slice(0,160));
} finally {
  clearTimeout(timer);
  if (browser?.pid) {
    try { process.kill(-browser.pid,'SIGKILL'); cleanup.groupSignal = 'sent'; }
    catch (e) { cleanup.groupSignal = e.code === 'ESRCH' ? 'group-absent' : 'failed'; }
    if (browser.exitCode === null && browser.signalCode === null) await new Promise(resolve => {
      const timer = setTimeout(resolve,2000); browser.once('exit',() => { clearTimeout(timer); resolve(); }); });
    cleanup.browserExitObserved = browser.exitCode !== null || browser.signalCode !== null;
  }
  if (server?.listening) {
    server.closeAllConnections();
    await new Promise(resolve => { const timer = setTimeout(resolve,2000);
      server.close(() => { cleanup.serverClosed = true; clearTimeout(timer); resolve(); }); });
  }
  const actual = realpathSync(temp);
  check(path.dirname(actual) === tempReal && path.basename(actual).startsWith('qft-water-browser-'), 'TEMP_CONTAINMENT');
  rmSync(actual,{recursive:true,force:true}); cleanup.tempRemoved = true;
  rmSync(stageReal,{recursive:true,force:true}); cleanup.stageRemoved = true;
  console.log('QFT_WATER_CLEANUP=' + JSON.stringify(cleanup));
  check(cleanup.browserExitObserved && cleanup.groupSignal !== 'failed' && cleanup.serverClosed && cleanup.tempRemoved && cleanup.stageRemoved, 'CLEANUP');
}
console.log('QFT_WATER_RESULT=' + JSON.stringify({ sourceCommit:env.EXPECTED_SHA, runId:env.GITHUB_RUN_ID,
  probeId:env.PROBE_ID, node:process.version, image:env.ImageVersion, chrome:'158.0.8127.88',
  profileSHA256:sha(profileBytes), result, cleanup, scope:'fixed water computational comparison only' }));
