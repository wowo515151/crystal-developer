import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { mkdtempSync, readFileSync, realpathSync, rmSync, existsSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';
import { stageSolverPackages } from './stage-solver-packages.mjs';
import { sendLocalText } from './local-static-host.mjs';
import { runNativeCapturedChainB, inspectCapturedChainBProject, capturedChainBNativeSnapshot } from '../packages/sdk/src/chain-b-native.mjs';

const check = (ok, code) => { if (!ok) throw Error(code); };
const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const profilePath = 'solver-pipeline/hosted-chain-b-concurrency/profile.json';
const profile = JSON.parse(readFileSync(profilePath));
const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
check(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted' &&
  process.env.RUNNER_OS === 'Linux' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
  process.env.GITHUB_REF === 'refs/heads/main' && process.env.GITHUB_RUN_ATTEMPT === '1' &&
  process.env.GITHUB_WORKFLOW_REF === 'wowo515151/crystal-developer/.github/workflows/hosted-chain-b-concurrency.yml@refs/heads/main' &&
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
const prefix='chain-b-concurrency-';
const temp=mkdtempSync(join(process.env.RUNNER_TEMP,prefix));
const assets=resolve('assets/solvers'), evidence=resolve('dataviewer-evidence/solver-packages.json');
check(!existsSync(assets) && !existsSync(evidence), 'STAGING_COLLISION');
const cleanup={browserExitObserved:false,serverClosed:false,tempRemoved:false,stagedAssetsRemoved:false};
let browser,server,timer,result,primary;
try {
  const manifest=join(temp,'manifest.json');
  writeFileSync(manifest,JSON.stringify({schema:1,packages:[spec]}));
  const staged=await stageSolverPackages(resolve('.'),manifest);
  check(staged.packages[0].archiveSHA256 === 'e0f1a844efa178e4000ecf22c88006fff55cc19e1ef374ccf8180fbf5bb946f2','ARCHIVE');
  const built=buildOwnedWorkbench(join(temp,'build'));
  const output=JSON.parse(readFileSync(join(built.output,'workbench-build.json')));
  const routes=new Map();
  for (const item of output.files) {
    const bytes=readFileSync(join(built.output,item.path));
    check(bytes.length === item.bytes && sha(bytes) === item.sha256,'BUILD_PIN');
    routes.set('/'+item.path,bytes);
  }
  for (const path of ['scripts/chain-b-hosted-concurrency.mjs','tests/fixtures/rdkit-descriptors-reference.json'])
    routes.set('/'+path,readFileSync(path));
  const pinned = new Set(profile.files.map(file => file.path));
  check(Array.isArray(profile.registryModules) && profile.registryModules.length <= 100 &&
    profile.registryModules.every(path => /^dataviewer\/solvers\/[A-Za-z0-9_./-]+\.(?:mjs|js)$/.test(path) &&
      !path.includes('..') && pinned.has(path)), 'REGISTRY_CLOSURE');
  for (const path of profile.registryModules) routes.set('/'+path, readFileSync(path));
  for (const name of ['openchemlib.js','resources.json']) routes.set('/assets/solvers/'+name,readFileSync(join(assets,name)));
  routes.set('/assets/solvers/chain-b-captured-worker.mjs',readFileSync('scripts/chain-b-captured-browser-worker.mjs'));
  routes.set('/assets/solvers/chain-b-runtime.json',readFileSync('scripts/chain-b-runtime-identity.json'));
  routes.set('/index.html',Buffer.from('<!doctype html><html><head><meta charset="utf-8"></head><body><script type="module" src="/scripts/chain-b-hosted-concurrency.mjs"></script></body></html>'));
  const nonce=randomBytes(24).toString('hex');
  let accept,reject,origin;
  const outcome=new Promise((yes,no)=>{accept=yes;reject=no;});
  server=createServer(async(req,res)=>{
    if(req.headers.host !== new URL(origin).host){res.writeHead(400);res.end();return;}
    if(req.method === 'POST' && req.url === '/__chain_b_concurrency'){
      if(req.headers.origin !== origin || req.headers['x-fixture-nonce'] !== nonce){res.writeHead(403);res.end();return;}
      try {
        const chunks=[];let length=0;
        for await(const chunk of req){length+=chunk.length;check(length<=1046528,'REPORT_SIZE');chunks.push(chunk);}
        const report=JSON.parse(Buffer.concat(chunks).toString('utf8'));
        res.writeHead(200);res.end();accept(report);
      } catch {res.writeHead(400);res.end();reject(Error('REPORT_PARSE'));}
      return;
    }
    const url=new URL(req.url,origin), bytes=routes.get(url.pathname);
    if(req.method !== 'GET' || !bytes || (url.search && !(url.pathname==='/index.html' && url.search==='?nonce='+nonce))){
      res.writeHead(404);res.end();return;
    }
    const type=url.pathname.endsWith('.html')?'text/html; charset=utf-8':
      url.pathname.endsWith('.json')?'application/json; charset=utf-8':
      url.pathname.endsWith('.css')?'text/css; charset=utf-8':'text/javascript; charset=utf-8';
    sendLocalText(res,bytes,type);
  });
  await new Promise((yes,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',yes);});
  origin='http://127.0.0.1:'+server.address().port;
  browser=spawn(chrome,['--headless','--no-first-run','--no-default-browser-check','--disable-background-networking',
    '--disable-component-update','--disable-sync','--disable-extensions','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--user-data-dir='+join(temp,'chrome'),origin+'/index.html?nonce='+nonce],{detached:true,stdio:['ignore','ignore','pipe']});
  let diagnostic='';
  browser.stderr.on('data',c=>{diagnostic=(diagnostic+c.toString()).slice(-4096);});
  browser.once('error',()=>reject(Error('BROWSER_SPAWN')));
  browser.once('exit',code=>reject(Error(/No usable sandbox|Failed to move to new namespace/i.test(diagnostic)
    ?'BROWSER_SANDBOX_UNAVAILABLE':'BROWSER_EXIT_'+code)));
  timer=setTimeout(()=>reject(Error('BROWSER_TIMEOUT')),120000);
  const browserReport=await outcome;
  check(browserReport.ok,'BROWSER_'+String(browserReport.code??'INVALID').replace(/[^A-Z_0-9]/g,'').slice(0,64));
  const request=browserReport.request;
  const before=capturedChainBNativeSnapshot();
  check(before.running===0 && before.queued===0,'NATIVE_INITIAL');
  const controllers=Array.from({length:11},()=>new AbortController());
  const tasks=controllers.map(c=>runNativeCapturedChainB(request,c.signal).then(value=>({ok:true,value}),e=>({ok:false,code:e.code})));
  const full=capturedChainBNativeSnapshot();
  check(full.running===2 && full.queued===8,'NATIVE_FULL');
  for(let i=3;i<10;i++) controllers[i].abort();
  const rejected=await tasks[10];
  check(!rejected.ok && rejected.code==='RESOURCE_LIMIT','NATIVE_CAP');
  for(let i=3;i<10;i++){const r=await tasks[i];check(!r.ok && r.code==='CANCELLED','QUEUED_CANCEL');}
  // Yield a turn for admitted work; counters, not elapsed time, establish worker creation.
  await new Promise(done=>setImmediate(done));
  const running=capturedChainBNativeSnapshot();
  check(running.running===2 && running.queued===1 && running.workersStarted===before.workersStarted+2,'NATIVE_STARTED');
  controllers[0].abort();
  const afterCancel=capturedChainBNativeSnapshot();
  check(afterCancel.running===2 && afterCancel.queued===1 && afterCancel.workersExited===running.workersExited,'NATIVE_RETAINED');
  const cancelled=await tasks[0];
  check(!cancelled.ok && cancelled.code==='CANCELLED','NATIVE_CANCEL');
  const survivor=await tasks[1], queued=await tasks[2];
  check(survivor.ok && queued.ok && survivor.value.trust==='native-produced' && queued.value.trust==='native-produced','NATIVE_SURVIVORS');
  const final=capturedChainBNativeSnapshot();
  check(final.running===0 && final.queued===0 && final.workersStarted===before.workersStarted+3 &&
    final.workersExited===before.workersExited+3,'NATIVE_SETTLED');
  const nativeProject=survivor.value.project, queuedProject=queued.value.project;
  const [a,b,c]=await Promise.all([browserReport.survivorProject,browserReport.reuseProject,nativeProject].map(p=>inspectCapturedChainBProject(p)));
  const q=await inspectCapturedChainBProject(queuedProject);
  const binding=x=>x.evidence.result.outputs[0].artifact.sha256;
  check(binding(a)===binding(b) && binding(c)===binding(q),'SURVIVOR_BINDING');
  check(browserReport.mode === 'independent-worker-jobs' && browserReport.pair.bindings.length === 2 &&
    browserReport.pair.bindings.every(value => value.artifact === binding(a) &&
      value.inputs === a.evidence.result.inputsSHA256 && value.definition === a.evidence.result.definitionSHA256), 'PAIR_BINDING');
  check(a.evidence.result.inputsSHA256===c.evidence.result.inputsSHA256 &&
    a.evidence.result.definitionSHA256===c.evidence.result.definitionSHA256,'SOURCE_BINDING');
  result={sourceCommit:expected,runId:process.env.GITHUB_RUN_ID,probeId:probe,profileSHA256:sha(readFileSync(profilePath)),
    buildManifestSHA256:built.manifestSHA256,buildFiles:built.files,browserReport,
    native:{snapshots:{before,full,running,afterCancel,final},cancelledPublicationRejected:true,nativeProject,queuedProject},
    scope:'Independent worker jobs on authored water; two browser computations acknowledged and inspected. Persistent browser workers do not expose OS exit or CPU overlap. Browser cooperative cancellation settles on acknowledgment; Node waits for worker exit. No kernel threads, speed, global A+B cap, or DAG branch claim.'};
} catch(e){primary=String(e.message).replace(/[^A-Za-z0-9_ -]/g,'').slice(0,96);}
finally {
  clearTimeout(timer);
  if(browser?.pid){
    try{process.kill(-browser.pid,'SIGKILL');}catch(e){if(e.code!=='ESRCH')primary??='BROWSER_CLEANUP';}
    if(browser.exitCode===null && browser.signalCode===null)
      await new Promise(done=>{const t=setTimeout(done,2000);browser.once('exit',()=>{clearTimeout(t);done();});});
    cleanup.browserExitObserved=browser.exitCode!==null || browser.signalCode!==null;
  }
  if(server?.listening){
    server.closeAllConnections();
    await new Promise(done=>{const t=setTimeout(done,2000);server.close(()=>{cleanup.serverClosed=true;clearTimeout(t);done();});});
  }
  try {
    check(dirname(realpathSync(temp))===realpathSync(process.env.RUNNER_TEMP) &&
      realpathSync(temp).startsWith(resolve(process.env.RUNNER_TEMP,prefix)),'TEMP_CONTAINMENT');
    rmSync(temp,{recursive:true,force:true});cleanup.tempRemoved=true;
    check(assets===resolve('assets/solvers') && evidence===resolve('dataviewer-evidence/solver-packages.json'),'STAGE_CONTAINMENT');
    if(existsSync(assets))rmSync(assets,{recursive:true,force:true});
    if(existsSync(evidence))rmSync(evidence);
    cleanup.stagedAssetsRemoved=true;
  } catch{primary??='CLEANUP_UNCONFIRMED';}
}
console.log('CHAIN_B_CONCURRENCY_CLEANUP='+JSON.stringify(cleanup));
if(primary || !cleanup.browserExitObserved || !cleanup.serverClosed || !cleanup.tempRemoved || !cleanup.stagedAssetsRemoved){
  console.log('CHAIN_B_CONCURRENCY_FAILURE='+JSON.stringify({sourceCommit:expected,runId:process.env.GITHUB_RUN_ID,primary,cleanup}));
  process.exitCode=1;
} else console.log('CHAIN_B_CONCURRENCY_RESULT='+JSON.stringify({...result,cleanup}));
