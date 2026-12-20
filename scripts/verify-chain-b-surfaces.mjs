import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, existsSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';
import { stageSolverPackages } from './stage-solver-packages.mjs';
import { sendLocalText } from './local-static-host.mjs';
import { runNativeCapturedChainB, inspectCapturedChainBProject, selectCapturedChainBCandidate, capturedChainBNativeSnapshot } from '../packages/sdk/src/chain-b-native.mjs';
import { canonical } from '../packages/imports/src/json.ts';
import { dispatchCapturedChainBAgent } from '../packages/sdk/src/chain-b-agent.mjs';

const check = (ok, code) => { if (!ok) throw Error(code); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const profilePath = 'solver-pipeline/hosted-chain-b-surfaces/profile.json';
const profile = JSON.parse(readFileSync(profilePath));
const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
check(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted' &&
  process.env.RUNNER_OS === 'Linux' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
  process.env.GITHUB_REF === 'refs/heads/main' && process.env.GITHUB_RUN_ATTEMPT === '1' &&
  process.env.GITHUB_WORKFLOW_REF === 'wowo515151/crystal-developer/.github/workflows/hosted-chain-b-surfaces.yml@refs/heads/main' &&
  /^[0-9a-f]{40}$/.test(expected) && process.env.GITHUB_SHA === expected &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(probe) &&
  process.version === 'v24.22.3' && process.env.ImageVersion === '20261129.29.1', 'IDENTITY');
check(execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim() === expected, 'HEAD');
for (const file of [...profile.files,...profile.assets]) {
  check(sha(readFileSync(file.path)) === file.sha256 &&
    execFileSync('git',['rev-parse','HEAD:' + file.path],{encoding:'utf8'}).trim() === file.gitBlob, 'SOURCE_PIN');
}
const chrome = '/opt/google/chrome/google-chrome';
check(execFileSync(chrome,['--version'],{encoding:'utf8',timeout:15000}).trim() === 'Google Chrome 158.0.8127.88', 'CHROME_VERSION');
const spec = JSON.parse(readFileSync('solver-pipeline/packages.json')).packages.find(p => p.name === 'openchemlib');
check(spec.version === '9.26.0' && spec.license === 'BSD-3-Clause' &&
  spec.url === 'https://registry.npmjs.org/openchemlib/-/openchemlib-9.26.0.tgz' &&
  spec.integrity === 'sha512-pbB641c9ykhZC8eRjqQzaaYhMOWiyp2RTsZo/fvgw7fie6fvMkgzsSvK+6/ERSOTZzyZ4X8ukhJG/MxI7aGFMA==', 'OCL_PIN');
const temp = mkdtempSync(join(process.env.RUNNER_TEMP,'chain-b-surfaces-'));
const assets = resolve('assets/solvers'), evidence = resolve('dataviewer-evidence/solver-packages.json');
check(!existsSync(assets) && !existsSync(evidence), 'STAGING_COLLISION');
const cleanup = { browserExitObserved:false, serverClosed:false, tempRemoved:false, stagedAssetsRemoved:false };
let browser, server, timer, result, primary, cliDiagnostic;
try {
  const manifest = join(temp,'manifest.json');
  writeFileSync(manifest, JSON.stringify({schema:1,packages:[spec]}));
  const staged = await stageSolverPackages(resolve('.'), manifest);
  check(staged.packages[0].archiveSHA256 === 'e0f1a844efa178e4000ecf22c88006fff55cc19e1ef374ccf8180fbf5bb946f2', 'ARCHIVE');
  const built = buildOwnedWorkbench(join(temp,'build'));
  const output = JSON.parse(readFileSync(join(built.output,'workbench-build.json')));
  const routes = new Map();
  for (const item of output.files) {
    const bytes = readFileSync(join(built.output,item.path));
    check(bytes.length === item.bytes && sha(bytes) === item.sha256, 'BUILD_PIN');
    routes.set('/' + item.path, bytes);
  }
  for (const path of ['apps/web/chain-b/index.html','apps/web/chain-b/hosted-fixture.mjs',
    'tests/fixtures/rdkit-descriptors-reference.json']) routes.set('/' + path, readFileSync(path));
  routes.set('/apps/web/chain-b/entry.mjs', readFileSync('apps/web/chain-b/entry.mjs'));
  for (const name of ['openchemlib.js','resources.json']) routes.set('/assets/solvers/' + name, readFileSync(join(assets,name)));
  routes.set('/assets/solvers/chain-b-captured-worker.mjs', readFileSync('scripts/chain-b-captured-browser-worker.mjs'));
  routes.set('/assets/solvers/chain-b-runtime.json', readFileSync('scripts/chain-b-runtime-identity.json'));
  for (const path of ['/index.html','/apps/web/chain-b/index.html']) {
    const html = routes.get(path).toString('utf8');
    check(html.split('</body>').length === 2, 'HTML');
    routes.set(path, Buffer.from(html.replace('</body>', '<script type="module" src="/apps/web/chain-b/hosted-fixture.mjs"></script>\n</body>')));
  }
  const nonce = randomBytes(24).toString('hex');
  let accept, reject, origin;
  const outcome = new Promise((yes,no) => { accept=yes; reject=no; });
  server = createServer(async (req,res) => {
    if (req.headers.host !== new URL(origin).host) { res.writeHead(400); res.end(); return; }
    if (req.method === 'POST' && req.url === '/__chain_b_result') {
      if (req.headers.origin !== origin || req.headers['x-fixture-nonce'] !== nonce) { res.writeHead(403); res.end(); return; }
      try {
        const chunks=[]; let length=0;
        for await (const chunk of req) { length += chunk.length; check(length <= 1046528, 'REPORT_SIZE'); chunks.push(chunk); }
        const report=JSON.parse(Buffer.concat(chunks).toString('utf8'));
        res.writeHead(200); res.end(); accept(report);
      } catch { res.writeHead(400); res.end(); reject(Error('REPORT_PARSE')); }
      return;
    }
    const url = new URL(req.url,origin), bytes = routes.get(url.pathname);
    if (req.method !== 'GET' || !bytes || (url.search &&
      !(['/index.html','/apps/web/chain-b/index.html'].includes(url.pathname) && url.search === '?nonce=' + nonce))) {
      res.writeHead(404); res.end(); return;
    }
    const type = url.pathname.endsWith('.html') ? 'text/html; charset=utf-8' : url.pathname.endsWith('.css') ? 'text/css; charset=utf-8'
      : url.pathname.endsWith('.json') ? 'application/json; charset=utf-8' : 'text/javascript; charset=utf-8';
    sendLocalText(res,bytes,type);
  });
  await new Promise((yes,no) => { server.once('error',no); server.listen(0,'127.0.0.1',yes); });
  origin = 'http://127.0.0.1:' + server.address().port;
  browser = spawn(chrome,['--headless','--no-first-run','--no-default-browser-check','--disable-background-networking',
    '--disable-component-update','--disable-sync','--disable-extensions','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--user-data-dir=' + join(temp,'chrome'),origin + '/apps/web/chain-b/index.html?nonce=' + nonce],
    {detached:true,stdio:['ignore','ignore','pipe']});
  let diagnostic='';
  browser.stderr.on('data', c => { diagnostic=(diagnostic+c.toString()).slice(-4096); });
  browser.once('error',() => reject(Error('BROWSER_SPAWN')));
  browser.once('exit',code => reject(Error(/No usable sandbox|Failed to move to new namespace/i.test(diagnostic)
    ? 'BROWSER_SANDBOX_UNAVAILABLE' : 'BROWSER_EXIT_' + code)));
  timer=setTimeout(() => reject(Error('BROWSER_TIMEOUT')),120000);
  const browserReport=await outcome;
  check(browserReport.ok && browserReport.standalone && browserReport.embedded, 'BROWSER_' + String(browserReport.code ?? 'INVALID').replace(/[^A-Z_0-9]/g,'').slice(0,64));
  const a=browserReport.standalone, b=browserReport.embedded;
  check(a.ensembleSHA256 === b.ensembleSHA256 && a.capture.sha256 === b.capture.sha256 &&
    a.selection.candidate.candidateSHA256 === b.selection.candidate.candidateSHA256, 'BROWSER_PARITY');
  const imported=await inspectCapturedChainBProject(b.project);
  check(imported.trust === 'integrity-checked-untrusted' && (await selectCapturedChainBCandidate(b.project,b.selection.candidate.seed)).candidate.candidateSHA256 ===
    b.selection.candidate.candidateSHA256, 'BROWSER_INERT');
  const request={version:1,capture:b.capture,options:{forceFieldTable:'MMFF94',maxIterations:1000,conformerCount:2}};
  const native=await runNativeCapturedChainB(request);
  const agent=JSON.parse(await dispatchCapturedChainBAgent(JSON.stringify({protocolVersion:1,requestId:'chain-b-qualification',
    method:'studies.runCapturedChainB',arguments:[request]})));
  check(agent.ok && agent.value.trust === 'native-produced', 'AGENT');
  const cliProcess=spawnSync(process.execPath,['apps/headless/commands/chain-b-captured.mjs'], { input:JSON.stringify({
    protocolVersion:1,requestId:'chain-b-cli',method:'studies.runCapturedChainB',arguments:[request]}),
    timeout:60000,maxBuffer:1046528 });
  if (cliProcess.error || cliProcess.status !== 0) {
    const code = value => String(value ?? 'none').replace(/[^A-Za-z0-9_]/g,'').slice(0,48);
    const stderr = cliProcess.stderr ?? Buffer.alloc(0);
    const stderrCode = /\b(?:ERR_[A-Z_]+|MODULE_NOT_FOUND|ENOENT|EPIPE|EACCES)\b/.exec(stderr.toString('utf8'))?.[0];
    cliDiagnostic = { status:cliProcess.status, signal:cliProcess.signal, errorCode:code(cliProcess.error?.code),
      stderrCode:code(stderrCode), stderrBytes:stderr.length, stderrSHA256:sha(stderr), stdoutBytes:cliProcess.stdout?.length ?? 0 };
    throw Error('CLI_EXIT_STATUS_' + code(cliProcess.status) + '_SIGNAL_' + code(cliProcess.signal) +
      '_ERROR_' + code(cliProcess.error?.code) + '_STDERR_' + code(stderrCode));
  }
  const cli=JSON.parse(cliProcess.stdout.toString('utf8'));
  check(cli.ok && cli.value.trust === 'native-produced', 'CLI');
  const nv=native.evidence.result.outputs[0].artifact.value, av=agent.value.evidence.result.outputs[0].artifact.value;
  const bv=imported.evidence.result.outputs[0].artifact.value;
  const compare = (x,y) => x.outcome === y.outcome && x.attempts.length === y.attempts.length &&
    x.attempts.every((p,i) => { const q=y.attempts[i]; return p.status === q.status && p.seed === q.seed &&
      p.status === 'success' && Math.abs(p.minimizedEnergy-q.minimizedEnergy) <= 1e-8 &&
      p.coordinatesAngstrom.length === q.coordinatesAngstrom.length && p.coordinatesAngstrom.every((v,j) =>
        v.every((n,k) => Math.abs(n-q.coordinatesAngstrom[j][k]) <= 1e-8)); });
  check(compare(nv,av) && compare(nv,bv) && compare(nv,cli.value.evidence.result.outputs[0].artifact.value), 'NATIVE_PARITY');
  const before=capturedChainBNativeSnapshot(), activeAbort=new AbortController();
  const pending=runNativeCapturedChainB(request,activeAbort.signal);
  const cancelled=pending.then(() => false,e => e.code === 'CANCELLED');
  await new Promise(resolve => setImmediate(resolve));
  const running=capturedChainBNativeSnapshot();
  check(running.workersStarted === before.workersStarted + 1 && running.running === 1, 'ACTIVE_WORKER');
  activeAbort.abort();
  check(await cancelled, 'ACTIVE_CANCEL');
  const settled=capturedChainBNativeSnapshot();
  check(settled.workersExited === before.workersExited + 1 && settled.running === 0, 'ACTIVE_SETTLEMENT');
  const abort=new AbortController(); abort.abort();
  let rejected=false; try { await runNativeCapturedChainB(request,abort.signal); } catch(e) { rejected=e.code === 'CANCELLED'; }
  check(rejected, 'PREABORT');
  const malformed=JSON.parse(await dispatchCapturedChainBAgent(JSON.stringify({protocolVersion:1,requestId:'bad',
    method:'studies.runCapturedChainB',arguments:[{...request,options:{...request.options,conformerCount:5}}]})));
  check(!malformed.ok && malformed.error.code === 'VALIDATION_FAILED', 'MALFORMED');
  const damaged=JSON.parse(b.project); damaged.revisions.at(-1).document.authoredRecords[0].result.outputs[0].artifact.value.selectedSeed=99;
  rejected=false; try { await inspectCapturedChainBProject(JSON.stringify(damaged)); } catch { rejected=true; }
  check(rejected, 'TAMPER');
  // Rebind every enclosing digest so the semantic inspector, not an outer hash,
  // must reject the incompatible units and status code.
  const rehash=async change => {
    const envelope=JSON.parse(b.project), revision=envelope.revisions.at(-1), doc=revision.document;
    const record=doc.authoredRecords[0], node=record.result.results[0];
    change(node.artifact.value);
    const hashValue=async v => sha(Buffer.from(canonical(v)));
    node.artifact.sha256=await hashValue(node.artifact.value);
    node.receipt.outputSHA256=node.artifact.sha256;
    record.result.outputs=[JSON.parse(JSON.stringify(node))];
    const {sha256:ignored,...body}=record; record.sha256=await hashValue(body);
    revision.hash=sha(Buffer.from(JSON.stringify(doc)));
    return JSON.stringify(envelope);
  };
  for (const change of [v => { v.energyUnits='invented'; }, v => { v.attempts[0].statusCode=6; }]) {
    rejected=false; try { await inspectCapturedChainBProject(await rehash(change)); } catch { rejected=true; }
    check(rejected, 'RESEALED_SEMANTICS');
  }
  result={sourceCommit:expected,runId:process.env.GITHUB_RUN_ID,probeId:probe,profileSHA256:sha(readFileSync(profilePath)),
    buildManifestSHA256:built.manifestSHA256,buildFiles:built.files,browserReport,nativeProject:native.project,
    agentProject:agent.value.project,cliProject:cli.value.project,nativeLifecycle:{before,running,settled},
    negativeChecks:['preabort','active-worker-exit','malformed','tamper','rebound-units','rebound-status'],
    parity:'Browser surfaces exact; SDK, serialized agent and spawned fixed CLI versus browser coordinates and energy absolute 1e-8 software comparison.',
    scope:'Authored reduced V2000 only; no physical, live-source, guest, early CPU-stop or full Chain B qualification.'};
} catch (error) { primary=String(error.message).replace(/[^A-Za-z0-9_ -]/g,'').slice(0,96); }
finally {
  clearTimeout(timer);
  if (browser?.pid) {
    try { process.kill(-browser.pid,'SIGKILL'); } catch (e) { if (e.code !== 'ESRCH') primary ??= 'BROWSER_CLEANUP'; }
    if (browser.exitCode === null && browser.signalCode === null)
      await new Promise(done => { const t=setTimeout(done,2000); browser.once('exit',() => {clearTimeout(t);done();}); });
    cleanup.browserExitObserved=browser.exitCode !== null || browser.signalCode !== null;
  }
  if (server?.listening) {
    server.closeAllConnections();
    await new Promise(done => { const t=setTimeout(done,2000);server.close(() => {cleanup.serverClosed=true;clearTimeout(t);done();}); });
  }
  try {
    check(dirname(realpathSync(temp)) === realpathSync(process.env.RUNNER_TEMP) &&
      realpathSync(temp).startsWith(resolve(process.env.RUNNER_TEMP,'chain-b-surfaces-')), 'TEMP_CONTAINMENT');
    rmSync(temp,{recursive:true,force:true});cleanup.tempRemoved=true;
    // Only remove the exact newly created hosted staging members.
    check(assets === resolve('assets/solvers') && evidence === resolve('dataviewer-evidence/solver-packages.json'), 'STAGE_CONTAINMENT');
    if (existsSync(assets)) rmSync(assets,{recursive:true,force:true});
    if (existsSync(evidence)) rmSync(evidence);
    cleanup.stagedAssetsRemoved=true;
  } catch { primary ??= 'CLEANUP_UNCONFIRMED'; }
}
console.log('CHAIN_B_SURFACES_CLEANUP=' + JSON.stringify(cleanup));
if (primary || !cleanup.browserExitObserved || !cleanup.serverClosed || !cleanup.tempRemoved || !cleanup.stagedAssetsRemoved) {
  console.log('CHAIN_B_SURFACES_FAILURE=' + JSON.stringify({sourceCommit:expected,runId:process.env.GITHUB_RUN_ID,primary,cliDiagnostic,cleanup}));
  process.exitCode=1;
} else console.log('CHAIN_B_SURFACES_RESULT=' + JSON.stringify({...result,cleanup}));
