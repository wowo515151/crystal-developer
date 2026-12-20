// Hosted-only: actual workbench controls, fixed authored capture, fixed OCL provisioning.
import { createHash } from 'node:crypto';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { stageSolverPackages } from './stage-solver-packages.mjs';
import { createChainBServer, chainBStaticFiles } from './serve-chain-b.mjs';
import { stripTypeScriptTypes } from 'node:module';

const check=(v,c)=>{if(!v)throw Error(c);};
const sha=b=>createHash('sha256').update(b).digest('hex');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const expected=process.env.EXPECTED_SHA??'', probe=process.env.PROBE_ID??'';
check(process.env.GITHUB_ACTIONS==='true' && process.env.RUNNER_ENVIRONMENT==='github-hosted' &&
  process.env.RUNNER_OS==='Linux' && process.env.GITHUB_REPOSITORY==='wowo515151/crystal-developer' &&
  process.env.GITHUB_REF==='refs/heads/main' && process.env.GITHUB_RUN_ATTEMPT==='1' &&
  process.env.GITHUB_WORKFLOW_REF==='wowo515151/crystal-developer/.github/workflows/hosted-standalone-chain-b-replay.yml@refs/heads/main' &&
  /^[0-9a-f]{40}$/.test(expected) && process.env.GITHUB_SHA===expected &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(probe) &&
  process.version==='v24.22.3' && process.env.ImageVersion==='20261129.29.1','HOST_IDENTITY');
check(execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()===expected,'HEAD');
const profilePath='solver-pipeline/hosted-standalone-chain-b-replay/profile.json';
const profile=JSON.parse(readFileSync(profilePath)), pins=new Set();
for(const item of [...profile.files,...profile.assets]){
  check(!pins.has(item.path) && sha(readFileSync(item.path))===item.sha256 &&
    execFileSync('git',['rev-parse','HEAD:'+item.path],{encoding:'utf8'}).trim()===item.gitBlob,'SOURCE_PIN');
  pins.add(item.path);
}
const chrome='/opt/google/chrome/google-chrome';
check(execFileSync(chrome,['--version'],{encoding:'utf8',timeout:15000}).trim()==='Google Chrome 158.0.8127.88','CHROME');
const spec=JSON.parse(readFileSync('solver-pipeline/packages.json')).packages.find(p=>p.name==='openchemlib');
check(spec.version==='9.26.0' && spec.license==='BSD-3-Clause' &&
  spec.url==='https://registry.npmjs.org/openchemlib/-/openchemlib-9.26.0.tgz' &&
  spec.integrity==='sha512-pbB641c9ykhZC8eRjqQzaaYhMOWiyp2RTsZo/fvgw7fie6fvMkgzsSvK+6/ERSOTZzyZ4X8ukhJG/MxI7aGFMA==','OCL_PIN');
const prefix='standalone-b-replay-', temp=mkdtempSync(join(process.env.RUNNER_TEMP,prefix));
const assets=resolve('assets/solvers'), evidence=resolve('dataviewer-evidence/solver-packages.json');
check(!existsSync(assets)&&!existsSync(evidence),'STAGING_COLLISION');
const cleanup={browserExitObserved:false,serversClosed:false,tempRemoved:false,stagedAssetsRemoved:false};
let browser, server, defaultServer, socket, report, failure;
const waitExit=child=>new Promise(done=>{
  if(!child || child.exitCode!==null || child.signalCode!==null){done(true);return;}
  const t=setTimeout(()=>done(false),3000);child.once('exit',()=>{clearTimeout(t);done(true);});
});
const close=server=>new Promise(done=>{
  if(!server?.listening){done(true);return;}
  server.closeAllConnections();server.close(()=>done(true));
});

// This substitution is confined to the one authored provider response.
function providerFixture(sdf){
  const forward=globalThis.fetch.bind(globalThis),calls=[];
  Object.defineProperty(globalThis,'__bReplayCalls',{value:calls});
  globalThis.fetch=(input,init)=>{
    const url=new URL(typeof input==='string'?input:input.url,location.href);
    if(url.origin===location.origin)return forward(input,init);
    if(url.href!=='https://pubchem.ncbi.nlm.nih.gov/rest/pug/compound/cid/1/SDF?record_type=3d')
      throw Error('UNEXPECTED_PROVIDER');
    calls.push(url.href);return Promise.resolve(new Response(sdf,{status:200,headers:{'Content-Type':'chemical/x-mdl-sdfile'}}));
  };
}
async function exercise(){
  const check=(v,c)=>{if(!v)throw Error(c);};
  const el=id=>{const n=document.getElementById(id);check(n,'MISSING_'+id);return n;};
  const b=id=>el(id), text=id=>b(id).textContent;
  const wait=async predicate=>{
    const end=performance.now()+60000;
    while(!predicate()){check(performance.now()<end,'UI_TIMEOUT');await new Promise(r=>setTimeout(r,25));}
  };
  await wait(()=>text('runtime').includes('host provisioned'));
  const part=n=>document.querySelector('[data-source-part="'+n+'"]');
  part('cids').value='1';part('acquire').click();
  await wait(()=>part('status').textContent.startsWith('Retained '));
  b('cid').value='1';b('use').click();b('prepare').click();
  await wait(()=>!b('run').disabled);b('run').click();
  await wait(()=>text('status').startsWith('Ensemble retained.')||text('status').startsWith('Run unavailable:'));
  check(text('status').startsWith('Ensemble retained.'),'FIRST_RUN');
  b('export-project').click();const original=b('project').value;
  const first=JSON.parse(original).revisions.at(-1).document.authoredRecords[0].result;
  b('project').value=original;b('project').dispatchEvent(new Event('input'));b('inspect').click();
  await wait(()=>text('status').startsWith('Imported evidence inspected.'));
  check(b('run-replay').disabled&&b('prepare-replay').disabled,'INERT');
  b('load-replay').click();await wait(()=>text('replay-status').startsWith('Source and parameters checked'));
  const preview=JSON.parse(text('replay-preview'));
  check(preview.dependencies.included.includes('captured-sdf')&&preview.dependencies.referenceOnly[0].version==='9.26.0','DEPENDENCIES');
  b('prepare-replay').click();await wait(()=>text('replay-status').startsWith('Fresh request prepared.'));
  check(!b('run-replay').disabled,'PREPARED');
  b('project').value=original+' ';b('project').dispatchEvent(new Event('input'));
  check(b('run-replay').disabled&&b('prepare-replay').disabled,'EDIT_INVALIDATES');
  b('project').value=original;b('project').dispatchEvent(new Event('input'));
  b('load-replay').click();await wait(()=>text('replay-status').startsWith('Source and parameters checked'));
  b('prepare-replay').click();await wait(()=>text('replay-status').startsWith('Fresh request prepared.'));
  b('run-replay').click();await wait(()=>text('status').startsWith('Fresh result retained.')||text('status').startsWith('Replay unavailable:'));
  check(text('status').startsWith('Fresh result retained.'),'REPLAY');
  const comparison=JSON.parse(text('replay-comparison'));
  check(comparison.comparison==='exact-binding-match'&&comparison.old.artifactSHA256===first.outputs[0].artifact.sha256&&
    comparison.old.definitionSHA256===first.definitionSHA256&&comparison.old.inputsSHA256===first.inputsSHA256,'BINDINGS');
  check(globalThis.__bReplayCalls.length===1,'NO_REFETCH');
  b('export-project').click();const fresh=b('project').value;
  check(fresh!==original,'FRESH_PROJECT');
  return {original,comparison,providerCalls:globalThis.__bReplayCalls.length,previewProjectSHA256:preview.projectSHA256,
    freshBytes:new TextEncoder().encode(fresh).length};
}

try{
  const manifest=join(temp,'manifest.json');
  writeFileSync(manifest,JSON.stringify({schema:1,packages:[spec]}));
  const staged=await stageSolverPackages(resolve('.'),manifest);
  check(staged.packages[0].archiveSHA256==='e0f1a844efa178e4000ecf22c88006fff55cc19e1ef374ccf8180fbf5bb946f2','ARCHIVE');
  // Fixed standalone route table. The worker's emitted .js entry aliases only
  // the corresponding pinned first-party TypeScript, as in the hosted build.
  const routes=new Map(), js='text/javascript; charset=utf-8';
  for(const file of chainBStaticFiles){
    let body=readFileSync(file);
    if(file.endsWith('.ts'))body=Buffer.from(stripTypeScriptTypes(body.toString('utf8'),{mode:'strip'}));
    routes.set('/'+file,{type:file.endsWith('.html')?'text/html; charset=utf-8':js,body});
  }
  routes.set('/',routes.get('/apps/web/chain-b/index.html'));
  routes.set('/packages/chains/src/chain-b-study.js',routes.get('/packages/chains/src/chain-b-study.ts'));
  for(const name of ['openchemlib.js','resources.json'])
    routes.set('/assets/solvers/'+name,{type:name.endsWith('.json')?'application/json':js,body:readFileSync(join(assets,name))});
  routes.set('/assets/solvers/chain-b-captured-worker.mjs',{type:js,body:readFileSync('scripts/chain-b-captured-browser-worker.mjs')});
  routes.set('/assets/solvers/chain-b-runtime.json',{type:'application/json',body:readFileSync('scripts/chain-b-runtime-identity.json')});
  const policy="default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self' https://pubchem.ncbi.nlm.nih.gov; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
  server=createServer((req,res)=>{
    const address=server.address(), host=address&&typeof address==='object'?'127.0.0.1:'+address.port:'';
    const route=req.headers.host===host&&req.method==='GET'&&routes.get(req.url);
    res.writeHead(route?200:404,{'Content-Type':route?route.type:'text/plain','Content-Security-Policy':policy,
      'X-Content-Type-Options':'nosniff','Cache-Control':'no-store'});
    res.end(route?route.body:undefined);
  });
  defaultServer=createChainBServer();
  const listen=s=>new Promise((yes,no)=>{s.once('error',no);s.listen(0,'127.0.0.1',()=>yes(s.address().port));});
  const port=await listen(server), defaultPort=await listen(defaultServer);
  const url='http://127.0.0.1:'+port+'/';
  browser=spawn(chrome,['--headless','--no-first-run','--no-default-browser-check','--disable-background-networking',
    '--disable-component-update','--disable-sync','--disable-extensions','--disable-gpu',
    '--proxy-server=http://127.0.0.1:9','--proxy-bypass-list=127.0.0.1','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',
    '--remote-debugging-address=127.0.0.1','--remote-debugging-port=0','--user-data-dir='+join(temp,'chrome'),'about:blank'],
    {detached:true,stdio:['ignore','ignore','pipe']});
  let diagnostic='',debugPort;
  browser.stderr.on('data',chunk=>{diagnostic=(diagnostic+chunk).slice(-4096);});
  for(let i=0;i<100&&!debugPort;i++){
    check(browser.exitCode===null,'CHROME_EXIT');
    try{debugPort=Number(readFileSync(join(temp,'chrome','DevToolsActivePort'),'utf8').split('\n')[0]);}catch{}
    if(!debugPort)await sleep(100);
  }
  check(Number.isInteger(debugPort)&&debugPort>0,/No usable sandbox|Failed to move to new namespace/i.test(diagnostic)?'SANDBOX_UNAVAILABLE':'CDP_START');
  const pages=await fetch('http://127.0.0.1:'+debugPort+'/json/list').then(r=>r.json());
  const page=pages.find(p=>p.type==='page'&&p.url==='about:blank');
  check(page?.webSocketDebuggerUrl?.startsWith('ws://127.0.0.1:'+debugPort+'/'),'CDP_PAGE');
  socket=new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((yes,no)=>{
    const t=setTimeout(()=>no(Error('CDP_OPEN')),5000);
    socket.addEventListener('open',()=>{clearTimeout(t);yes();},{once:true});
    socket.addEventListener('error',()=>{clearTimeout(t);no(Error('CDP_SOCKET'));},{once:true});
  });
  let seq=0;
  function command(method,params={}){
    const id=++seq;
    return new Promise((yes,no)=>{
      const timer=setTimeout(()=>{socket.removeEventListener('message',receive);no(Error('CDP_TIMEOUT_'+method));},90000);
      function receive(event){
        const packet=JSON.parse(String(event.data));if(packet.id!==id)return;
        clearTimeout(timer);socket.removeEventListener('message',receive);
        if(packet.error||packet.result?.exceptionDetails)no(Error('CDP_ERROR_'+method+' '+
          String(packet.error?.message??packet.result.exceptionDetails.exception?.description??'').slice(0,300)));
        else yes(packet.result);
      }
      socket.addEventListener('message',receive);socket.send(JSON.stringify({id,method,params}));
    });
  }
  async function evaluate(fn){
    const out=await command('Runtime.evaluate',{expression:'('+fn.toString()+')()',awaitPromise:true,returnByValue:true});
    return out.result.value;
  }
  async function navigate(target){
    await command('Page.navigate',{url:target});
    for(let i=0;i<100;i++){
      try{const r=await command('Runtime.evaluate',{expression:'location.href === '+JSON.stringify(target)+' && document.readyState === "complete"',returnByValue:true});
        if(r.result.value===true)return;}catch{}
      await sleep(100);
    }
    throw Error('NAVIGATION');
  }
  await command('Page.enable');
  const fixture=JSON.parse(readFileSync('tests/fixtures/rdkit-descriptors-reference.json','utf8')).cases[0];
  check(fixture.id==='rdkit-water-v2000','FIXTURE');
  const sdf=fixture.input.molBlock+'> <PUBCHEM_COMPOUND_CID>\n1\n\n$$$$\n';
  await command('Page.addScriptToEvaluateOnNewDocument',{source:'('+providerFixture.toString()+')('+JSON.stringify(sdf)+')'});
  await navigate(url);
  const browserResult=await evaluate(exercise);
  const original=browserResult.original;
  await navigate('http://127.0.0.1:'+defaultPort+'/');
  const missing=await command('Runtime.evaluate',{expression:
    '(async()=>{const p=document.getElementById("project");p.value='+JSON.stringify(original)+
    ';p.dispatchEvent(new Event("input"));document.getElementById("load-replay").click();'+
    'const wait=async f=>{const end=performance.now()+15000;while(!f()){if(performance.now()>end)throw Error("MISSING_HOST_WAIT");await new Promise(r=>setTimeout(r,25));}};'+
    'await wait(()=>document.getElementById("replay-status").textContent.startsWith("Source and parameters checked"));'+
    'document.getElementById("prepare-replay").click();await wait(()=>document.getElementById("replay-status").textContent.startsWith("Fresh request prepared"));'+
    'return {disabled:document.getElementById("run-replay").disabled,status:document.getElementById("runtime").textContent};})()',
    awaitPromise:true,returnByValue:true});
  check(missing.result.value?.disabled && missing.result.value.status.startsWith('Run unavailable:'),'MISSING_HOST');
  report={sourceCommit:expected,runId:process.env.GITHUB_RUN_ID,probe,profileSHA256:sha(readFileSync(profilePath)),
    originalSHA256:sha(browserResult.original),comparison:browserResult.comparison,
    providerCalls:browserResult.providerCalls,previewProjectSHA256:browserResult.previewProjectSHA256,
    freshBytes:browserResult.freshBytes,missing:missing.result.value,
    scope:'Standalone authored water, mocked capture; explicit fresh fixed-host replay and missing-host denial.'};
}catch(e){failure=e;console.error('STANDALONE_CHAIN_B_REPLAY_PRIMARY='+String(e?.message??e).replace(/[^A-Za-z0-9_ -]/g,'').slice(0,160));}
finally{
  socket?.close();
  if(browser?.pid){
    try{process.kill(-browser.pid,'SIGKILL');}catch(e){if(e.code!=='ESRCH')failure??=Error('BROWSER_CLEANUP');}
    cleanup.browserExitObserved=await waitExit(browser);
  }
  cleanup.serversClosed=(await close(server))&&(await close(defaultServer));
  try{
    const actual=realpathSync(temp),parent=realpathSync(process.env.RUNNER_TEMP);
    check(dirname(actual)===parent&&actual.startsWith(resolve(parent,prefix)),'TEMP_CONTAINMENT');
    rmSync(actual,{recursive:true,force:true});cleanup.tempRemoved=true;
    check(assets===resolve('assets/solvers')&&evidence===resolve('dataviewer-evidence/solver-packages.json'),'STAGE_CONTAINMENT');
    if(existsSync(assets))rmSync(assets,{recursive:true,force:true});
    if(existsSync(evidence))rmSync(evidence);
    cleanup.stagedAssetsRemoved=true;
  }catch{failure??=Error('CLEANUP');}
}
console.log('STANDALONE_CHAIN_B_REPLAY_CLEANUP='+JSON.stringify(cleanup));
if(failure||!Object.values(cleanup).every(Boolean)){
  console.log('STANDALONE_CHAIN_B_REPLAY_FAILURE='+JSON.stringify({sourceCommit:expected,runId:process.env.GITHUB_RUN_ID,
    primary:String(failure?.message??'CLEANUP').replace(/[^A-Za-z0-9_ -]/g,'').slice(0,160),cleanup}));
  process.exitCode=1;
}else console.log('STANDALONE_CHAIN_B_REPLAY_RESULT='+JSON.stringify({...report,cleanup}));
