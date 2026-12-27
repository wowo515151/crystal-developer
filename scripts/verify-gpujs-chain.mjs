import { finishChainBWorkbench } from './chain-b-workbench-cleanup.mjs';
import { createHash, randomBytes } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { appendFileSync, mkdtempSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { stageDataViewerSelectedSolvers } from './stage-dataviewer-selected-solvers.mjs';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';
import { sendLocalText } from './local-static-host.mjs';

const check = (v,c) => { if (!v) throw Error(c); };
const sha = b => createHash('sha256').update(b).digest('hex');
const profilePath = 'solver-pipeline/hosted-gpujs-chain/profile.json';
const profile = JSON.parse(readFileSync(profilePath,'utf8'));
const expected = process.env.EXPECTED_SHA ?? '', probe = process.env.PROBE_ID ?? '';
check(process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted' &&
  process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' && process.env.GITHUB_REF === 'refs/heads/main' &&
  process.env.GITHUB_EVENT_NAME === 'workflow_dispatch' && process.env.GITHUB_RUN_ATTEMPT === '1' &&
  /^[0-9a-f]{40}$/.test(expected) && process.env.GITHUB_SHA === expected &&
  /^[0-9a-f-]{36}$/.test(probe) && process.versions.node === '24.22.3' &&
  process.env.ImageVersion === '20261129.29.1' && !process.env.NODE_OPTIONS && !process.env.NODE_PATH &&
  profile.version === 1, 'IDENTITY');
const chrome = '/opt/google/chrome/google-chrome';
check(execFileSync(chrome,['--version'],{encoding:'utf8',timeout:15000}).trim() === 'Google Chrome 158.0.8127.88','BROWSER_VERSION');
for (const item of profile.files) check(sha(readFileSync(item.path)) === item.sha256,'SOURCE_PIN');
const temp = mkdtempSync(join(process.env.RUNNER_TEMP,'genuine-chain-b-gpujs-'));
const cleanup = {browserExitObserved:false,groupSignal:null,serverClosed:false,tempRemoved:false};
let browser,server,timer,result,primaryFailure,serverStarted = false;
try {
  const { gpuJsMatmulAvailability, executeGpuJsMatmulChain } = await import('../packages/chains/src/gpujs-matmul-study.ts');
  check(!gpuJsMatmulAvailability().available,'NODE_AVAILABILITY');
  const unsupported = await executeGpuJsMatmulChain({a:[[1,0],[0,1]],b:[[1,0],[0,1]]});
  check(unsupported.outputs[0].status === 'failed' && unsupported.outputs[0].code === 'GPUJS_UNAVAILABLE' &&
    !unsupported.outputs[0].artifact,'NODE_UNAVAILABLE');
  const sdk = await import('../packages/sdk/src/gpujs-matmul-browser.mjs');
  const { dispatchGpuJsMatmulAgent } = await import('../packages/sdk/src/gpujs-matmul-agent.mjs');
  const matrices = {a:[[1,0],[0,1]],b:[[1,0],[0,1]]};
  const command = JSON.stringify({protocolVersion:1,requestId:'node-check',method:'studies.runGpuJsMatmul',arguments:[matrices]});
  const sdkResult = await sdk.executeGpuJsMatmulChain(matrices);
  const agentResult = JSON.parse(await dispatchGpuJsMatmulAgent(command));
  check(!sdk.gpuJsMatmulAvailability().available && sdkResult.outputs[0].code === 'GPUJS_UNAVAILABLE' &&
    !sdkResult.outputs[0].artifact && !agentResult.ok && agentResult.error.code === 'DEPENDENCY_UNAVAILABLE', 'NODE_SDK');
  const built = buildOwnedWorkbench(join(temp,'build'));
  const manifestBytes = readFileSync(join(built.output,'workbench-build.json'));
  check(sha(manifestBytes) === built.manifestSHA256,'BUILD_MANIFEST');
  const output = JSON.parse(manifestBytes.toString('utf8')), routes = new Map();
  for (const item of output.files) {
    check(/^[A-Za-z0-9_./-]+$/.test(item.path) && item.path.split('/').every(p=>p && p!=='.' && p!=='..'),'OUTPUT_PATH');
    const bytes = readFileSync(join(built.output,item.path));
    check(bytes.length === item.bytes && sha(bytes) === item.sha256,'OUTPUT_PIN'); routes.set('/'+item.path,bytes);
  }
  const staged = await stageDataViewerSelectedSolvers(built.output);
  check(staged.gpuJs.bundleBlob === '2d3f0ab784b8c667cab83854bd480a6ea950125d','GPU_PIN');
  const runtime = 'dataviewer/solvers/adapters/gpujs-runtime/gpu-browser.min.js';
  const runtimeDirectory = runtime.slice(0, runtime.lastIndexOf('/') + 1);
  const expectedFiles = new Set(['gpu-browser.min.js', 'GPU.js-LICENSE.txt', 'Acorn-LICENSE.txt',
    'gl-wiretap-LICENSE.txt', 'gl-wiretap-NOTICE.txt'].map(name => runtimeDirectory + name));
  for (const item of staged.gpuJs.files) {
    check(expectedFiles.delete(item.path) && !routes.has('/' + item.path), 'GPU_INVENTORY');
    const bytes = readFileSync(join(built.output, item.path));
    check(bytes.length === item.bytes && sha(bytes) === item.sha256, 'GPU_FILE_PIN');
    routes.set('/' + item.path, bytes);
  }
  check(expectedFiles.size === 0, 'GPU_INVENTORY');
  const fixture = 'apps/web/owned-workbench/hosted-gpujs-chain.mjs';
  check(profile.files.some(x=>x.path===fixture),'FIXTURE_PIN'); routes.set('/'+fixture,readFileSync(fixture));
  const html = routes.get('/index.html').toString('utf8');
  check(html.split('</body>').length === 2,'HTML_BINDING');
  routes.set('/index.html',Buffer.from(html.replace('</body>','<script type="module" src="/'+fixture+'"></script>\n</body>')));
  const nonce = randomBytes(24).toString('hex');
  const policy = "default-src 'self'; script-src 'self' 'unsafe-eval' 'wasm-unsafe-eval'; worker-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'";
  let accept,reject,origin;
  const outcome = new Promise((yes,no)=>{accept=yes;reject=no;}); void outcome.catch(()=>{});
  server = createServer(async (request,response)=>{
    if (request.headers.host !== new URL(origin).host) { response.writeHead(403).end(); return; }
    if (request.method === 'POST' && request.url === '/__gpujs_chain_result') {
      if (request.headers.origin !== origin || request.headers['x-probe-nonce'] !== nonce) { response.writeHead(403).end(); return; }
      try {
        const chunks=[]; let size=0;
        for await (const chunk of request) { size+=chunk.length; check(size<=128,'REPORT'); chunks.push(chunk); }
        const report=JSON.parse(Buffer.concat(chunks).toString('utf8'));
        check(Object.keys(report).length===1 && ['PASS','AVAILABILITY','PLAN','INVALID','RESULT','PRODUCT','LEGACY','REFERENCE','CANCEL','REUSE','LEASE','ACK','SURVIVOR','Q_WAIT','Q_ACK','Q_EVENT','Q_CLOSE','Q_REJECT','SDK_AVAILABILITY','SDK_IDENTITY','AGENT_INVALID','SDK_CANCEL','PROJECT_REOPEN','PROJECT_INVALID','UI_READY','UI_INVALID','UI_CANCEL','UI_STALE','UI_RESULT','UI_SAVE','UI_PROJECT','UI_OPEN','UI_PACKAGE','OTHER'].includes(report.code),'REPORT');
        response.writeHead(200).end(); accept(report.code);
      } catch { response.writeHead(400).end(); reject(Error('REPORT')); }
      return;
    }
    const url=new URL(request.url,origin), bytes=routes.get(url.pathname);
    const approvedModuleQuery = url.pathname === '/dataviewer/orbitals/library.mjs' &&
      url.search === '?cafes-fixed-native-v1';
    const probePage = url.pathname === '/index.html' && url.search === '?nonce=' + nonce;
    if (request.method !== 'GET' || !bytes || (url.search && !probePage && !approvedModuleQuery)) {
      response.writeHead(404).end(); return;
    }
    const path=url.pathname, type=path.endsWith('.html')?'text/html; charset=utf-8':path.endsWith('.css')?'text/css; charset=utf-8':
      path.endsWith('.json')?'application/json; charset=utf-8':/\.(mjs|js)$/.test(path)?'text/javascript; charset=utf-8':'application/octet-stream';
    const mime = path.endsWith('.txt') ? 'text/plain; charset=utf-8' : type;
    sendLocalText(response,bytes,mime,200,policy);
  });
  await new Promise((yes,no)=>{server.once('error',no);server.listen(0,'127.0.0.1',yes);});
  serverStarted=true; origin='http://127.0.0.1:'+server.address().port;
  for (const item of staged.gpuJs.files) {
    if (item.path === runtime) continue;
    const notice = await fetch(origin + '/' + item.path, { signal: AbortSignal.timeout(5000) });
    check(notice.status === 200 && notice.headers.get('content-type') === 'text/plain; charset=utf-8' &&
      sha(Buffer.from(await notice.arrayBuffer())) === item.sha256, 'GPU_NOTICE_RESPONSE');
  }
  const orbitalPath = '/dataviewer/orbitals/library.mjs';
  const orbitalPin = profile.files.find(item => item.path === orbitalPath.slice(1));
  const moduleResponse = await fetch(origin + orbitalPath + '?cafes-fixed-native-v1', { signal: AbortSignal.timeout(5000) });
  check(moduleResponse.status === 200 && moduleResponse.headers.get('content-type') === 'text/javascript; charset=utf-8' &&
    orbitalPin && sha(Buffer.from(await moduleResponse.arrayBuffer())) === orbitalPin.sha256, 'ORBITAL_ROUTE_PIN');
  for (const invalid of [orbitalPath + '?cafes-fixed-native-v2', '/index.html?cafes-fixed-native-v1',
    orbitalPath + '?nonce=' + nonce]) {
    const response = await fetch(origin + invalid, { signal: AbortSignal.timeout(5000) });
    check(response.status === 404, 'ORBITAL_ROUTE_SCOPE');
  }
  browser=spawn(chrome,['--headless','--no-first-run','--no-default-browser-check','--disable-background-networking',
    '--disable-component-update','--disable-sync','--disable-extensions','--enable-unsafe-swiftshader','--enable-unsafe-webgpu',
    '--use-webgpu-adapter=swiftshader','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--user-data-dir='+join(temp,'chrome'),origin+'/index.html?nonce='+nonce],{detached:true,stdio:'ignore'});
  browser.once('error',()=>reject(Error('BROWSER_SPAWN'))); browser.once('exit',()=>reject(Error('BROWSER_EXIT')));
  timer=setTimeout(()=>reject(Error('BROWSER_TIMEOUT')),120000);
  const code=await outcome; check(code==='PASS','FIXTURE_'+code);
  result={sourceCommit:expected,probeId:probe,runId:process.env.GITHUB_RUN_ID,profileSHA256:sha(readFileSync(profilePath)),
    buildManifestSHA256:built.manifestSHA256,nodeUnavailable:true,code,scope:'Browser-only fixed GPU.js operator; software WebGPU, bounded 2 and 8 sizes, cancellation before publication and reuse.'};
} catch (error) { primaryFailure=error; }
finally {
  await finishChainBWorkbench({browser,server,serverStarted,timer,temp,runnerTemp:process.env.RUNNER_TEMP,
    stagingStarted:false,cleanup},primaryFailure);
}
if (primaryFailure) throw primaryFailure;
check(process.env.GITHUB_OUTPUT && result,'OUTPUT');
appendFileSync(process.env.GITHUB_OUTPUT,'code=PASS\n');
console.log('GPUJS_CHAIN_RESULT='+JSON.stringify({...result,cleanup}));
