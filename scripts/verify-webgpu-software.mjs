import { createServer } from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';

const sha = b => createHash('sha256').update(b).digest('hex');
const check = (ok, code) => { if (!ok) throw Error(code); };
const expected = process.env.EXPECTED_SHA, probe = process.env.PROBE_ID;
check(process.platform === 'linux' && process.env.GITHUB_REPOSITORY === 'wowo515151/crystal-developer' &&
  process.env.GITHUB_REF === 'refs/heads/main' && process.env.GITHUB_RUN_ATTEMPT === '1' &&
  process.env.GITHUB_WORKFLOW_REF === 'wowo515151/crystal-developer/.github/workflows/webgpu-software.yml@refs/heads/main' &&
  /^[0-9a-f]{40}$/.test(expected ?? '') && process.env.GITHUB_SHA === expected &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(probe ?? '') &&
  process.version === 'v24.22.3' && process.env.ImageVersion === '20261129.29.1' &&
  !process.env.NODE_OPTIONS && !process.env.NODE_PATH, 'HOST');
check(execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim() === expected, 'HEAD');
const chrome = '/opt/google/chrome/google-chrome';
const browserVersion = execFileSync(chrome,['--version'],{encoding:'utf8',timeout:15000}).trim();
check(browserVersion === 'Google Chrome 158.0.8127.88', 'BROWSER_VERSION');
const page = readFileSync('scripts/webgpu-environment-page.mjs');
const parent = realpathSync(process.env.RUNNER_TEMP);
const temp = mkdtempSync(join(parent,'webgpu-software-'));
const nonce = randomBytes(24).toString('hex');
let browser, server, timer, result, primary = null;
const cleanup = {browserExitObserved:false, groupSignal:null, serverClosed:false, tempRemoved:false};
try {
  let accept, reject;
  const outcome = new Promise((a,b) => {accept=a; reject=b;});
  void outcome.catch(() => {});
  server = createServer(async (req,res) => {
    if (req.headers.host !== new URL(origin).host) {res.writeHead(403).end(); return;}
    if (req.method === 'GET' && req.url === '/index?nonce='+nonce) {
      res.writeHead(200,{'content-type':'text/html; charset=utf-8'}).end('<!doctype html><meta charset="utf-8"><script type="module" src="/page.mjs"></script>'); return;
    }
    if (req.method === 'GET' && req.url === '/page.mjs') {res.writeHead(200,{'content-type':'text/javascript'}).end(page); return;}
    if (req.method !== 'POST' || req.url !== '/result' || req.headers.origin !== origin || req.headers['x-probe-nonce'] !== nonce) {res.writeHead(403).end(); return;}
    try {
      const chunks=[]; let size=0;
      for await (const chunk of req) {size+=chunk.length; check(size<=16384,'BODY'); chunks.push(chunk);}
      const r=JSON.parse(Buffer.concat(chunks).toString('utf8'));
      check(r.version===1 && ['secureContext','api','adapter','device','compute'].every(k=>typeof r[k]==='boolean') &&
        (r.error===null || ['NO_API','NO_ADAPTER','VALIDATION','Error','TypeError','OperationError','GPUValidationError','AbortError','NotSupportedError','UNCLASSIFIED'].includes(r.error)) &&
        Array.isArray(r.features) && r.features.length<=128 && r.features.every(x=>typeof x==='string' && /^[a-z0-9-]{1,64}$/.test(x)), 'REPORT');
      const info=r.info===null ? null : Object.fromEntries(['vendor','architecture','device','description'].map(k=>[k,typeof r.info?.[k]==='string' ? r.info[k].replace(/[^a-zA-Z0-9 ._+()/-]/g,'').slice(0,96) : '']));
      if (info) info.fallback=typeof r.info.fallback==='boolean' ? r.info.fallback : null;
      const limits=Object.fromEntries(['maxBufferSize','maxComputeWorkgroupSizeX','maxComputeInvocationsPerWorkgroup','maxStorageBufferBindingSize'].filter(k=>Number.isSafeInteger(r.limits?.[k]) && r.limits[k]>=0).map(k=>[k,r.limits[k]]));
      const shaderSHA256=typeof r.shaderSHA256==='string' && /^[a-f0-9]{64}$/.test(r.shaderSHA256) ? r.shaderSHA256 : null;
      const clean={version:1,secureContext:r.secureContext,api:r.api,adapter:r.adapter,info,features:r.features,limits,device:r.device,compute:r.compute,error:r.error,shaderSHA256};
      res.writeHead(200).end(); accept(clean);
    } catch {res.writeHead(400).end(); reject(Error('REPORT')); }
  });
  await new Promise((a,b)=>{server.once('error',b);server.listen(0,'127.0.0.1',a);});
  var origin='http://127.0.0.1:'+server.address().port;
  browser=spawn(chrome,['--headless','--enable-unsafe-swiftshader','--enable-unsafe-webgpu','--use-webgpu-adapter=swiftshader','--no-first-run','--no-default-browser-check','--disable-background-networking','--disable-component-update','--disable-sync','--disable-extensions','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1','--user-data-dir='+join(temp,'chrome'),origin+'/index?nonce='+nonce],{detached:true,stdio:['ignore','ignore','ignore']});
  browser.once('error',()=>reject(Error('BROWSER_SPAWN')));
  browser.once('exit',()=>reject(Error('BROWSER_EXIT')));
  timer=setTimeout(()=>reject(Error('BROWSER_TIMEOUT')),60000);
  result=await outcome;
} catch(e) {
  primary=['HOST','HEAD','BROWSER_SPAWN','BROWSER_EXIT','BROWSER_TIMEOUT','REPORT'].includes(e?.message) ? e.message : 'HOST_FAILURE';
} finally {
  clearTimeout(timer);
  if(browser?.pid) {
    try {process.kill(-browser.pid,'SIGKILL');cleanup.groupSignal='sent';} catch(e) {cleanup.groupSignal=e.code==='ESRCH'?'group-absent':'failed';}
    if(browser.exitCode===null && browser.signalCode===null) await new Promise(a=>{const t=setTimeout(a,2000);browser.once('exit',()=>{clearTimeout(t);a();});});
    cleanup.browserExitObserved=browser.exitCode!==null || browser.signalCode!==null;
  }
  if(server?.listening) {server.closeAllConnections();await new Promise(a=>{const t=setTimeout(a,2000);server.close(()=>{cleanup.serverClosed=true;clearTimeout(t);a();});});}
  try {const actual=realpathSync(temp);check(dirname(actual)===parent && actual.startsWith(resolve(parent,'webgpu-software-')),'CONTAINMENT');rmSync(actual,{recursive:true,force:true});cleanup.tempRemoved=true;} catch {primary??='TEMP_CLEANUP';}
}
console.log('WEBGPU_SOFTWARE_RESULT='+JSON.stringify({version:1,probe,source:expected,browserVersion,mode:'explicit-swiftshader-headless-chrome',pageSHA256:sha(page),result:result??null,primary,cleanup}));
if(primary || !cleanup.browserExitObserved || cleanup.groupSignal==='failed' || !cleanup.serverClosed || !cleanup.tempRemoved) process.exitCode=1;
