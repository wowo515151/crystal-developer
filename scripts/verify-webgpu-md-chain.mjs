import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { stageDataViewerWebgpuMd } from './stage-dataviewer-webgpu-md.mjs';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';
import { finishChainBWorkbench } from './chain-b-workbench-cleanup.mjs';
import { sendLocalText } from './local-static-host.mjs';

const check = (v,c) => { if (!v) throw Error(c); };
const sha = b => createHash('sha256').update(b).digest('hex');
const profilePath = 'solver-pipeline/hosted-webgpu-md-chain/profile.json';
const profile = JSON.parse(readFileSync(profilePath,'utf8'));
const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
check(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted' &&
  process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' && process.env.GITHUB_REF === 'refs/heads/main' &&
  process.env.GITHUB_EVENT_NAME === 'workflow_dispatch' && process.env.GITHUB_RUN_ATTEMPT === '1' &&
  process.env.GITHUB_WORKFLOW_REF === 'wowo515151/crystal-developer/.github/workflows/webgpu-md-chain.yml@refs/heads/main' &&
  /^[0-9a-f]{40}$/.test(expected) && process.env.GITHUB_SHA === expected &&
  /^[0-9a-f-]{36}$/.test(probe) && process.versions.node === '24.22.3' &&
  process.env.ImageVersion === '20261129.29.1' && !process.env.NODE_OPTIONS && !process.env.NODE_PATH &&
  profile.version === 1, 'IDENTITY');
const chrome = '/opt/google/chrome/google-chrome';
check(execFileSync(chrome,['--version'],{encoding:'utf8',timeout:15000}).trim() === 'Google Chrome 158.0.8127.88','BROWSER_VERSION');
for (const item of profile.files) check(sha(readFileSync(item.path)) === item.sha256,'SOURCE_PIN');
const temp = mkdtempSync(join(process.env.RUNNER_TEMP,'genuine-chain-b-'));
const cleanup = {browserExitObserved:false,groupSignal:null,serverClosed:false,tempRemoved:false};
let browser,server,timer,result,primaryFailure,serverStarted = false, phase = 'NODE_IMPORT';
try {
  const { webgpuMdLJAvailability, executeWebgpuMdLJChain } = await import('../packages/chains/src/webgpu-md-lj-study.ts');
  phase = 'NODE_AVAILABILITY';
  const input = {schema:1,sourceId:'node-unavailable',units:'reduced-lj',model:'lj-cut-shifted',
    box:[12,12,12],particles:[{id:'a',type:0,position:[1,1,1]},{id:'b',type:0,position:[3,1,1]}],
    epsilon:1,sigma:1,cutoff:2.8};
  check(!(await webgpuMdLJAvailability()).available,'NODE_AVAILABILITY');
  phase = 'NODE_UNAVAILABLE';
  const unsupported = await executeWebgpuMdLJChain(input);
  check(unsupported.outputs[0].status === 'failed' && unsupported.outputs[0].code === 'WEBGPU_UNAVAILABLE' &&
    !unsupported.outputs[0].artifact,'NODE_UNAVAILABLE');
  phase = 'BUILD';
  const built = buildOwnedWorkbench(join(temp,'build'));
  const manifestBytes = readFileSync(join(built.output,'workbench-build.json'));
  check(sha(manifestBytes) === built.manifestSHA256,'BUILD_MANIFEST');
  const output = JSON.parse(manifestBytes.toString('utf8')), routes = new Map();
  for (const item of output.files) {
    check(/^[A-Za-z0-9_./-]+$/.test(item.path) && item.path.split('/').every(p=>p && p!=='.' && p!=='..'),'OUTPUT_PATH');
    const bytes = readFileSync(join(built.output,item.path));
    check(bytes.length === item.bytes && sha(bytes) === item.sha256,'OUTPUT_PIN'); routes.set('/'+item.path,bytes);
  }
  phase = 'STAGE';
  const staged = await stageDataViewerWebgpuMd(built.output);
  check(staged.sourceCommit === 'f18e180488b6b8512ae8f858100e9d57248fe944' && staged.threeVersion === '0.181.2','GPU_PIN');
  phase = 'ROUTES';
  const runtimeRoot = 'assets/solvers/webgpu-md-f18e180488b6';
  function addRuntime(relative) {
    for (const entry of readdirSync(join(built.output,relative),{withFileTypes:true})) {
      check(/^[A-Za-z0-9_.-]+$/.test(entry.name) && entry.name!=='.' && entry.name!=='..','RUNTIME_PATH');
      const name = relative+'/'+entry.name;
      if (entry.isDirectory()) addRuntime(name);
      else { check(entry.isFile(),'RUNTIME_PATH'); routes.set('/'+name,readFileSync(join(built.output,name))); }
    }
  }
  addRuntime(runtimeRoot);
  for (const file of ['apps/web/owned-workbench/hosted-webgpu-md-chain.mjs',
    'solver-pipeline/webgpu-md-runtime/fixture-coverage.mjs','dataviewer/solvers/adapters/lammps-lj-contract.mjs']) {
    check(profile.files.some(x=>x.path===file),'FIXTURE_PIN'); routes.set('/'+file,readFileSync(file));
  }
  const fixture = 'apps/web/owned-workbench/hosted-webgpu-md-chain.mjs';
  const html = routes.get('/index.html').toString('utf8');
  check(html.split('</body>').length === 2,'HTML_BINDING');
  routes.set('/index.html',Buffer.from(html.replace('</body>','<script type="module" src="/'+fixture+'"></script>\n</body>')));
  phase = 'BROWSER_SETUP';
  const nonce = randomBytes(24).toString('hex');
  const policy = "default-src 'self'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'";
  let accept,reject,origin;
  const outcome = new Promise((yes,no)=>{accept=yes;reject=no;}); void outcome.catch(()=>{});
  server = createServer(async (request,response)=>{
    if (request.headers.host !== new URL(origin).host) { response.writeHead(403).end(); return; }
    if (request.method === 'POST' && request.url === '/__webgpu_md_chain_result') {
      if (request.headers.origin !== origin || request.headers['x-probe-nonce'] !== nonce) { response.writeHead(403).end(); return; }
      try {
        const chunks=[]; let size=0;
        for await (const chunk of request) { size+=chunk.length; check(size<=128,'REPORT'); chunks.push(chunk); }
        const report=JSON.parse(Buffer.concat(chunks).toString('utf8'));
        check(Object.keys(report).length===1 && ['PASS','AVAILABILITY','PLAN','INVALID','RESULT','REFERENCE','CANCEL','OTHER'].includes(report.code),'REPORT');
        response.writeHead(200).end(); accept(report.code);
      } catch { response.writeHead(400).end(); reject(Error('REPORT')); }
      return;
    }
    const url=new URL(request.url,origin), bytes=routes.get(url.pathname);
    if (!['GET','HEAD'].includes(request.method) || !bytes || (url.search && !(url.pathname==='/index.html' && url.search==='?nonce='+nonce))) {
      response.writeHead(404).end(); return;
    }
    const path=url.pathname, type=path.endsWith('.html')?'text/html; charset=utf-8':path.endsWith('.css')?'text/css; charset=utf-8':
      path.endsWith('.json')?'application/json; charset=utf-8':/\.(mjs|js)$/.test(path)?'text/javascript; charset=utf-8':'application/octet-stream';
    sendLocalText(response,bytes,type,200,policy);
  });
  await new Promise((yes,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',yes);});
  serverStarted=true; origin='http://127.0.0.1:'+server.address().port;
  browser=spawn(chrome,['--headless','--no-first-run','--no-default-browser-check','--disable-background-networking',
    '--disable-component-update','--disable-sync','--disable-extensions','--enable-unsafe-swiftshader','--enable-unsafe-webgpu',
    '--use-webgpu-adapter=swiftshader','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--user-data-dir='+join(temp,'chrome'),origin+'/index.html?nonce='+nonce],{detached:true,stdio:'ignore'});
  browser.once('error',()=>reject(Error('BROWSER_SPAWN'))); browser.once('exit',()=>reject(Error('BROWSER_EXIT')));
  timer=setTimeout(()=>reject(Error('BROWSER_TIMEOUT')),120000);
  phase = 'BROWSER_RESULT';
  const code=await outcome; check(code==='PASS','FIXTURE_'+code);
  result={sourceCommit:expected,probeId:probe,runId:process.env.GITHUB_RUN_ID,profileSHA256:sha(readFileSync(profilePath)),
    buildManifestSHA256:built.manifestSHA256,staged,nodeUnavailable:true,code,
    scope:'Fixed supplied-coordinate shifted LJ single point through the shared typed chain, software WebGPU reference and pre-abort only.'};
} catch (error) {
  const known = ['BROWSER_SPAWN','BROWSER_EXIT','BROWSER_TIMEOUT','FIXTURE_AVAILABILITY','FIXTURE_PLAN','FIXTURE_INVALID',
    'FIXTURE_RESULT','FIXTURE_REFERENCE','FIXTURE_CANCEL','FIXTURE_OTHER'];
  primaryFailure = Error(known.includes(error?.message) ? error.message : phase);
}
finally {
  await finishChainBWorkbench({browser,server,serverStarted,timer,temp,runnerTemp:process.env.RUNNER_TEMP,
    stagingStarted:false,cleanup},primaryFailure);
}
if (primaryFailure) throw primaryFailure;
check(process.env.GITHUB_OUTPUT && result,'OUTPUT');
appendFileSync(process.env.GITHUB_OUTPUT,'code=PASS\n');
console.log('WEBGPU_MD_CHAIN_RESULT='+JSON.stringify({...result,cleanup}));
