import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { bridgeCases } from '../tests/runtime/bridge-cases.ts';
import { assertHostedEnvironment } from './acquisition.mjs';
import { assertNoRootExtensions } from './bootstrap-policy.mjs';
const out='bridge-browser-evidence',dist=path.resolve('.bridge-dist'),base='/crystal-developer/',origin='http://127.0.0.1:4177';
const sha=value=>createHash('sha256').update(value).digest('hex');
const report={schema:1,task:'CD-015',kind:'browser-bridge',state:'running',sourceRepository:process.env.GITHUB_REPOSITORY,
 sourceCommit:process.env.GITHUB_SHA,sourceRef:process.env.GITHUB_REF,workflowRunId:process.env.GITHUB_RUN_ID,
 workflowRunAttempt:process.env.GITHUB_RUN_ATTEMPT,startedAt:new Date().toISOString(),observations:[],checks:[],
 pageErrors:[],consoleErrors:[],externalRequests:[],requestFailures:[],responses:[],
 limitations:['Synthetic fixed handlers and direct JavaScript isolation fixtures only.','No production scientific service or persistent artifact store is established by this check.']};
const save=()=>{mkdirSync(out,{recursive:true});const text=JSON.stringify(report,null,2)+'\n';assert.ok(Buffer.byteLength(text)<=4*1024*1024);writeFileSync(path.join(out,'report.json'),text);};
const mime={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.json':'application/json','.wasm':'application/wasm','.css':'text/css','.map':'application/json'};
function serve(request,response){
 try{
  const url=new URL(request.url,origin);if(!url.pathname.startsWith(base)){response.writeHead(404);response.end('outside base');return;}
  let relative=decodeURIComponent(url.pathname.slice(base.length));if(!relative||relative.endsWith('/'))relative+='index.html';
  assert.ok(!relative.includes('\\')&&relative.split('/').every(part=>part&&part!=='.'&&part!=='..'));
  const file=path.resolve(dist,relative);assert.ok(file.startsWith(dist+path.sep));
  if(!existsSync(file)){response.writeHead(404);response.end('missing');return;}
  const stat=lstatSync(file);assert.ok(stat.isFile()&&!stat.isSymbolicLink()&&stat.nlink===1);
  response.writeHead(200,{'Content-Type':mime[path.extname(file)]??'application/octet-stream','Cache-Control':'no-store'});response.end(readFileSync(file));
 }catch{response.writeHead(400);response.end('bad path');}
}
function noTokenFields(value){
 if(!value||typeof value!=='object')return;
 for(const [key,child]of Object.entries(value)){assert.ok(!['capabilityToken','nativeBridgeToken'].includes(key),'native token field leaked');noTokenFields(child);}
}
let server,browser,page;
try{
 assertHostedEnvironment();assertNoRootExtensions(process.cwd());save();
 const{default:ts}=await import('typescript');
 const common={target:ts.ScriptTarget.ES2022,module:ts.ModuleKind.ESNext,moduleResolution:ts.ModuleResolutionKind.Bundler,
  strict:true,noEmit:true,skipLibCheck:false,allowImportingTsExtensions:true,resolveJsonModule:true,allowSyntheticDefaultImports:true,types:[]};
 report.typeErrors=[];
 for(const check of[
  {name:'browser-host',files:['bridge-fixture/main.ts'],lib:['lib.es2022.d.ts','lib.esnext.disposable.d.ts','lib.dom.d.ts']},
  {name:'fixture-worker',files:['bridge-fixture/fixture.worker.ts','tests/runtime/build-assets.d.ts'],lib:['lib.es2022.d.ts','lib.esnext.disposable.d.ts','lib.webworker.d.ts']}
 ]){
  const program=ts.createProgram(check.files,{...common,lib:check.lib});
  report.typeErrors.push(...ts.getPreEmitDiagnostics(program).map(d=>({program:check.name,code:d.code,file:d.file?.fileName,message:ts.flattenDiagnosticMessageText(d.messageText,'\n')})));
 }
 save();assert.deepEqual(report.typeErrors,[],'bridge browser types');
 const{build}=await import('vite');await build({configFile:path.resolve('bridge-fixture/vite.config.mjs')});
 // Provision only after strict types and production bundling succeed.
 const began=Date.now();const provision=spawnSync(process.execPath,['node_modules/playwright/cli.js','install','--with-deps','chromium'],{stdio:'inherit',timeout:600000});
 report.browserProvision={exitCode:provision.status,elapsedMs:Date.now()-began};save();assert.equal(provision.status,0,'hosted browser provisioning');
 server=createServer(serve);await new Promise(resolve=>server.listen(4177,'127.0.0.1',resolve));
 const{chromium}=await import('@playwright/test');browser=await chromium.launch({headless:true});report.browserVersion=browser.version();
 const context=await browser.newContext();
 await context.route('**/*',route=>{
  const url=route.request().url();if(/^https?:/.test(url)&&!url.startsWith(origin+base)){report.externalRequests.push(url);save();return route.abort('blockedbyclient');}
  return route.continue();
 });
 page=await context.newPage();
 page.on('pageerror',error=>{report.pageErrors.push(error.message.slice(0,4000));save();});
 page.on('console',message=>{if(message.type()==='error'){report.consoleErrors.push(message.text().slice(0,4000));save();}});
 page.on('requestfailed',request=>{report.requestFailures.push({url:request.url(),failure:request.failure()});save();});
 page.on('response',response=>report.responses.push({url:response.url(),status:response.status(),type:response.headers()['content-type']}));
 await page.goto(origin+base,{waitUntil:'networkidle'});
 await page.waitForFunction(()=>window.bridgeProbe?.ready||Boolean(window.bridgeProbe?.error),null,{timeout:60000});
 assert.ok(!await page.evaluate(()=>window.bridgeProbe.error),'bridge fixture startup');
 for(const[index,fixture]of bridgeCases.entries()){
  await page.evaluate(name=>window.bridgeProbe.selectCase(name),fixture.name);
  const request={protocolVersion:1,runId:'bridge:browser:'+fixture.name,javascript:fixture.javascript,
   source:{hash:sha(fixture.javascript),revision:index},inputs:{fixture:true},seed:1,budget:{timeoutMs:5000,...fixture.budget}};
  const observed=await page.evaluate(async({request,cancelAfterMs,ignoreAbort,logDelayMs})=>{
   let settled=false;const pending=window.bridgeProbe.execute(request).then(result=>{settled=true;return result;});
   if(cancelAfterMs!==undefined){
    const deadline=performance.now()+2500;
    while(!window.bridgeProbe.snapshot().records.at(-1)?.calls&&!settled&&performance.now()<deadline)await new Promise(resolve=>setTimeout(resolve,5));
    if(!window.bridgeProbe.snapshot().records.at(-1)?.calls)throw new Error('Cancellation fixture never reached native dispatch');
    await new Promise(resolve=>setTimeout(resolve,cancelAfterMs));window.bridgeProbe.cancel(request.runId);
   }
   const result=await pending;
   if(ignoreAbort)await new Promise(resolve=>setTimeout(resolve,(logDelayMs??0)+40));
   const snapshot=window.bridgeProbe.snapshot();
   return{result,native:snapshot.records.at(-1),transport:{responseCount:snapshot.responseCount,injectedWrongRuns:snapshot.injectedWrongRuns,injectedDuplicates:snapshot.injectedDuplicates}};
  },{request,cancelAfterMs:fixture.cancelAfterMs,ignoreAbort:fixture.ignoreAbort,logDelayMs:fixture.logDelayMs});
  report.observations.push({name:fixture.name,expectedState:fixture.expectedState,javascriptHash:sha(fixture.javascript),...observed});save();
  const result=observed.result;assert.equal(result.state,fixture.expectedState,fixture.name+': '+JSON.stringify(result.error));
  assert.equal(result.runId,request.runId);assert.equal(result.stats.sourceHash,request.source.hash);assert.equal(result.stats.sourceRevision,index);
  assert.ok(result.stats.disposed||result.stats.hardStop);assert.equal(result.stats.workerTerminated,true);assert.equal(result.stats.cleanupError,undefined);
  if(fixture.errorCode)assert.equal(result.error?.code,fixture.errorCode,fixture.name);
  if(fixture.outcomeCode)assert.ok(result.bridge?.outcomes.some(item=>item.error?.code===fixture.outcomeCode),fixture.name+' missing capability outcome');
  if(fixture.minIgnored)assert.ok(result.bridge?.ignoredResponses>=fixture.minIgnored,fixture.name+' did not discard injected replies');
  if(fixture.name==='unawaited-operation')assert.equal(result.partialOutputs,true);
  if(['malformed-arguments','json-invalid-values','oversized-arguments','unavailable-stays-unavailable'].includes(fixture.name))assert.equal(observed.native.calls,0,'invalid request reached native handler');
  assert.equal(observed.native.broker.pending,0);assert.equal(observed.native.broker.closed,true);noTokenFields(observed);
  if(fixture.expectedState!=='succeeded'){
   const fresh={...request,runId:'fresh:'+fixture.name,javascript:'export default async function main(){}'};fresh.source={hash:sha(fresh.javascript),revision:index};
   const recovery=await page.evaluate(request=>window.bridgeProbe.execute(request),fresh);assert.equal(recovery.state,'succeeded');
   report.observations.at(-1).freshRecovery={state:recovery.state,disposed:recovery.stats.disposed};save();
  }
 }
 assert.deepEqual(report.pageErrors,[]);assert.deepEqual(report.consoleErrors,[]);assert.deepEqual(report.externalRequests,[]);assert.deepEqual(report.requestFailures,[]);
 assert.ok(report.responses.every(item=>item.status<400));assert.ok(report.responses.some(item=>item.url.endsWith('.wasm')&&item.type==='application/wasm'&&item.status===200));
 report.checks=['actual deferred guest Promises over dedicated Worker IPC','fixed schema-validated synthetic handlers; malformed/oversized data blocked',
  'typed errors remain in recovered-call outcomes','native token absent from guest and redacted observations','owned handles enforced; ordinary JSON data preserved',
  'outstanding operation fails with partial status','wrong-run/duplicate responses discarded before VM callbacks','cancellation and late native completion followed by fresh success'];
 report.state='succeeded';report.finishedAt=new Date().toISOString();save();
}catch(error){report.state='failed';report.failure={message:error.message,stack:error.stack};save();console.error(error);process.exitCode=1;}
finally{if(browser)await browser.close();if(server)await new Promise(resolve=>server.close(resolve));}
