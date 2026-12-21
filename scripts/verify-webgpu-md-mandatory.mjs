import { createServer } from 'node:http';
import { spawn, execFileSync } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, realpathSync, mkdtempSync, rmSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { webgpuMdInputIdentity } from '../dataviewer/solvers/adapters/webgpu-md-lj-contract.mjs';
import { input, evaluatedInput, reference } from '../solver-pipeline/webgpu-md-runtime/fixture-coverage.mjs';

const check=(v,c)=>{if(!v) throw Error(c);};
const sha=b=>createHash('sha256').update(b).digest('hex');
const expected=process.env.EXPECTED_SHA, probe=process.env.PROBE_ID;
check(process.platform==='linux' && process.version==='v24.22.3' && process.env.ImageVersion==='20261129.29.1' &&
  process.env.GITHUB_ACTIONS==='true' && process.env.RUNNER_ENVIRONMENT==='github-hosted' &&
  process.env.GITHUB_REPOSITORY==='wowo515151/crystal-developer' && process.env.GITHUB_REF==='refs/heads/main' &&
  process.env.GITHUB_RUN_ATTEMPT==='1' && process.env.HOSTED_EXECUTION_AUTHORIZED==='true' &&
  process.env.GITHUB_WORKFLOW_REF==='wowo515151/crystal-developer/.github/workflows/webgpu-md-mandatory.yml@refs/heads/main' &&
  /^[0-9a-f]{40}$/.test(expected??'') && expected===process.env.GITHUB_SHA &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(probe??'') &&
  /^[0-9]+$/.test(process.env.GITHUB_RUN_ID??'') && !process.env.NODE_OPTIONS && !process.env.NODE_PATH,'HOST');
check(execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()===expected,'HEAD');
const chrome='/opt/google/chrome/google-chrome';
const browserVersion=execFileSync(chrome,['--version'],{encoding:'utf8',timeout:15000}).trim();
check(/^Google Chrome [0-9.]{1,32}$/.test(browserVersion),'CHROME');
const root=join(process.env.RUNNER_TEMP,'webgpu-md-private-'+process.env.GITHUB_RUN_ID);
const manifestBytes=readFileSync(join(root,'site-manifest.json'));
const manifest=JSON.parse(manifestBytes);
check(manifest.schema===1 && manifest.sourceCommit==='f18e180488b6b8512ae8f858100e9d57248fe944' &&
  manifest.threeVersion==='0.181.2' && Array.isArray(manifest.files) && manifest.files.length<=110,'MANIFEST');
const routes=new Map();
for(const f of manifest.files) {
  check(/^[A-Za-z0-9._/-]+$/.test(f.name) && !f.name.split('/').includes('..') && !f.name.startsWith('/') &&
    !routes.has('/'+f.name) && f.bytes<=4000000,'ROUTE');
  const bytes=readFileSync(join(root,'site',f.name));
  check(bytes.length===f.bytes && sha(bytes)===f.sha256,'SITE_IDENTITY');
  routes.set('/'+f.name,bytes);
}
const identity=await webgpuMdInputIdentity(input);
const nonce=randomBytes(24).toString('hex');
const parent=realpathSync(process.env.RUNNER_TEMP);
const temp=mkdtempSync(join(parent,'webgpu-md-browser-'));
const cleanup={browserExitObserved:false,groupSignal:null,serverClosed:false,tempRemoved:false};
let browser,server,timer,report=null,primary=null,origin;
function validateReport(r) {
  check(r && Object.keys(r).every(k=>['schema','stage','secure','api','adapter','registry','negatives','inert','leases','consumer','inputSHA256','result',
    'reference','errors','passed','error'].includes(k)) && r.schema===1 && r.secure===true &&
    typeof r.api==='boolean' && r.inputSHA256===identity &&
    JSON.stringify(r.registry)===JSON.stringify({defaultExcluded:true,optInListed:true,provisioned:true,id:'webgpu-md-lj-shifted'}) &&
    JSON.stringify(r.inert)===JSON.stringify({rejected:['top-getter','deep-getter','top-toJSON','deep-toJSON',
      'class','symbol','sparse','array-class'],hookCalls:0}) &&
    JSON.stringify(r.negatives)===JSON.stringify(['units','overlap','duplicate','cell','count','preabort']),'REPORT');
  const info=r.adapter;
  if(info!==null) check(info && Object.keys(info).length===4 && ['vendor','architecture','description'].every(k=>
    typeof info[k]==='string' && /^[A-Za-z0-9 ._+()/-]{0,96}$/.test(info[k])) &&
    (typeof info.fallback==='boolean' || info.fallback===null),'ADAPTER');
  if(r.stage==='no-api' || r.stage==='no-adapter') {
    check(r.passed===false && r.result===null && r.reference===null && r.errors===null && r.leases===null && !r.error &&
      (r.stage==='no-api' ? !r.api : r.api) && info===null,'UNAVAILABLE'); return r;
  }
  if(r.stage==='non-swiftshader') {
    check(r.passed===false && info!==null && r.result===null && r.leases===null && !r.error &&
      (info.fallback!==true || !/swiftshader/i.test(Object.values(info).join(' '))),'NON_SOFTWARE'); return r;
  }
  const safeErrors=['REGISTRY','AVAILABILITY','NEGATIVE','INERT_INPUT','PREABORT','BINDING','GEOMETRY','FORCE_SHAPE','TOLERANCE','WEBGPU_UNAVAILABLE','DEVICE_LIMIT',
    'GPU_VALIDATION','INPUT_IDENTITY','LEASE_BUSY','LEASE_CANCEL','GPU_BUSY','CONSUMER','Error','TypeError','OperationError',
    'GPUValidationError','AbortError','NotSupportedError','UNCLASSIFIED'];
  if(r.error) {
    check(['validation','adapter','compute','compare'].includes(r.stage) && r.passed===false && safeErrors.includes(r.error),'ERROR_CODE');
    return {schema:1,stage:r.stage,secure:r.secure,api:r.api,adapter:info,negatives:r.negatives,error:r.error,passed:false};
  }
  check(r.stage==='completed' && r.passed===true && !r.error && info?.fallback===true &&
    /swiftshader/i.test(Object.values(info).join(' ')),'COMPUTE');
  check(JSON.stringify(r.leases)===JSON.stringify({busyRejected:true,cancelledBeforeCompletion:true,release:'after settlement',cap:1}),'LEASES');
  const v=r.result;
  check(JSON.stringify(r.consumer)===JSON.stringify({validated:true,jsonRoundtrip:true,metricCount:2,
    sourceId:input.sourceId,inputSHA256:identity,energy:v?.energy,metricRejected:true,bindingRejected:true,
    physicalForceVectors:false}),'CONSUMER');
  check(v && Object.keys(v).every(k=>['schema','state','sourceId','inputSHA256','model','units','energyConvention',
    'evaluatedPositions','evaluatedParameters','energy','forces','runtime'].includes(k)) &&
    v.schema===1 && v.state==='completed' && v.sourceId===input.sourceId && v.inputSHA256===identity &&
    v.model===input.model && v.units===input.units && v.runtime?.engine==='webgpu-md' && v.runtime?.commit===manifest.sourceCommit &&
    v.runtime?.three==='0.181.2' && Number.isFinite(v.energy) && Math.abs(v.energy)<100 &&
    JSON.stringify(v.evaluatedPositions)===JSON.stringify(evaluatedInput().positions) &&
    JSON.stringify(v.evaluatedParameters)===JSON.stringify(evaluatedInput().parameters),'BINDING');
  const oracle=reference(), {energy,forces}=oracle;
  check(oracle.includedPairs===2 && oracle.excludedPairs===4 && oracle.periodicPairs===1 &&
    r.reference?.includedPairs===2 && r.reference?.excludedPairs===4 && r.reference?.periodicPairs===1,'PAIR_COUNTS');
  check(Array.isArray(v.forces) && v.forces.length===4 && v.forces.every((f,i)=>f.id===forces[i].id &&
    Array.isArray(f.xyz) && f.xyz.length===3 && f.xyz.every(x=>Number.isFinite(x) && Math.abs(x)<100)),'FORCES');
  const eError=Math.abs(v.energy-energy), fError=Math.max(...v.forces.flatMap((f,i)=>f.xyz.map((x,j)=>Math.abs(x-forces[i].xyz[j]))));
  check(eError<=0.00002 && fError<=0.00005 && r.errors?.energyTolerance===0.00002 &&
    r.errors?.forceTolerance===0.00005 && Math.abs(r.errors.energy-eError)<1e-12 &&
    Math.abs(r.errors.force-fError)<1e-12 && Math.abs(r.reference.energy-energy)<1e-12 &&
    r.reference.forces.every((f,i)=>f.id===forces[i].id && f.xyz.every((x,j)=>Math.abs(x-forces[i].xyz[j])<1e-12)),'REFERENCE');
  return r;
}
try {
  let accept,reject;
  const outcome=new Promise((a,b)=>{accept=a;reject=b;}); void outcome.catch(()=>{});
  server=createServer(async(req,res)=>{
    if(req.headers.host!==new URL(origin).host) {res.writeHead(403).end();return;}
    if(req.method==='GET' && req.url==='/index?nonce='+nonce) {
      res.writeHead(200,{'content-type':'text/html; charset=utf-8','content-security-policy':
        "default-src 'none'; script-src 'self'; connect-src 'self'; base-uri 'none'; object-src 'none'"}).
        end('<!doctype html><meta charset="utf-8"><script type="module" src="/solver-pipeline/webgpu-md-runtime/probe-page.mjs?nonce='+nonce+'"></script>');return;
    }
    const route=req.url.split('?')[0], bytes=routes.get(route);
    if((req.method==='GET'||req.method==='HEAD') && bytes) {res.writeHead(200,{'content-type':/\.(?:mjs|js)$/.test(route)?'text/javascript':'text/plain',
      'cache-control':'no-store'}).end(req.method==='HEAD'?undefined:bytes);return;}
    if(req.method!=='POST' || req.url!=='/result' || req.headers.origin!==origin || req.headers['x-probe-nonce']!==nonce) {
      res.writeHead(403).end();return;
    }
    try {
      let size=0;const chunks=[];
      for await(const chunk of req) {size+=chunk.length;check(size<=16384,'BODY');chunks.push(chunk);}
      const r=validateReport(JSON.parse(Buffer.concat(chunks).toString('utf8')));
      res.writeHead(200).end();accept(r);
    } catch {res.writeHead(400).end();reject(Error('REPORT_REJECTED'));}
  });
  await new Promise((a,b)=>{server.once('error',b);server.listen(0,'127.0.0.1',a);});
  origin='http://127.0.0.1:'+server.address().port;
  // Explicit software-only qualification mode. No sandbox, watchdog or certificate bypass.
  browser=spawn(chrome,['--headless','--no-first-run','--no-default-browser-check','--disable-background-networking',
    '--disable-component-update','--disable-sync','--disable-extensions','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--enable-unsafe-swiftshader','--enable-unsafe-webgpu','--use-webgpu-adapter=swiftshader',
    '--user-data-dir='+join(temp,'chrome'),origin+'/index?nonce='+nonce],{detached:true,stdio:['ignore','ignore','ignore']});
  browser.once('error',()=>reject(Error('BROWSER_SPAWN')));
  browser.once('exit',()=>reject(Error('BROWSER_EXIT')));
  timer=setTimeout(()=>reject(Error('BROWSER_TIMEOUT')),90000);
  report=await outcome;
  check(report.stage==='completed' && report.passed===true && report.consumer?.validated===true,'MANDATORY_COMPUTE');
} catch(e) {
  primary=['REPORT_REJECTED','BROWSER_SPAWN','BROWSER_EXIT','BROWSER_TIMEOUT','MANDATORY_COMPUTE'].includes(e?.message)?e.message:'HOST_FAILURE';
} finally {
  clearTimeout(timer);
  if(browser?.pid) {
    try {process.kill(-browser.pid,'SIGKILL');cleanup.groupSignal='sent';} catch(e) {cleanup.groupSignal=e.code==='ESRCH'?'group-absent':'failed';}
    if(browser.exitCode===null && browser.signalCode===null) await new Promise(a=>{const t=setTimeout(a,2000);browser.once('exit',()=>{clearTimeout(t);a();});});
    cleanup.browserExitObserved=browser.exitCode!==null || browser.signalCode!==null;
  }
  if(server?.listening) {server.closeAllConnections();await new Promise(a=>{const t=setTimeout(a,2000);
    server.close(()=>{cleanup.serverClosed=true;clearTimeout(t);a();});});}
  try {const actual=realpathSync(temp);check(dirname(actual)===parent && actual.startsWith(resolve(parent,'webgpu-md-browser-')),'CONTAINMENT');
    rmSync(actual,{recursive:true,force:true});cleanup.tempRemoved=true;} catch {primary??='TEMP_CLEANUP';}
}
console.log('WEBGPU_MD_LJ_RESULT='+JSON.stringify({schema:1,source:expected,probe,run:process.env.GITHUB_RUN_ID,
  image:process.env.ImageVersion,browserVersion,mode:'explicit-swiftshader',sourceCommit:manifest.sourceCommit,
  threeVersion:manifest.threeVersion,threeIntegrity:manifest.threeIntegrity,manifestSHA256:sha(manifestBytes),
  fileCount:routes.size,report:report?{stage:report.stage,passed:report.passed,adapter:report.adapter,consumer:report.consumer,errors:report.errors,leases:report.leases,inputSHA256:report.inputSHA256,error:report.error??null}:null,primary,cleanup}));
if(primary || report?.stage!=='completed' || report?.passed!==true || !cleanup.browserExitObserved || cleanup.groupSignal==='failed' || !cleanup.serverClosed || !cleanup.tempRemoved) process.exitCode=1;
