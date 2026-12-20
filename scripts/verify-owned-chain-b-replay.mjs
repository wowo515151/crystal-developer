// Hosted-only: actual workbench controls, fixed authored capture, fixed OCL provisioning.
import { createHash } from 'node:crypto';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { buildOwnedWorkbench } from './build-owned-workbench.mjs';
import { verifyOwnedWorkbenchBuild } from './verify-owned-workbench-build.mjs';
import { stageSolverPackages } from './stage-solver-packages.mjs';
import { createChainBServer } from './serve-chain-b.mjs';
import { replayNativeCapturedChainB } from '../packages/sdk/src/chain-b-native.mjs';
import { dispatchCapturedChainBAgent } from '../packages/sdk/src/chain-b-agent.mjs';

const check=(v,c)=>{if(!v)throw Error(c);};
const sha=b=>createHash('sha256').update(b).digest('hex');
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
const expected=process.env.EXPECTED_SHA??'', probe=process.env.PROBE_ID??'';
check(process.env.GITHUB_ACTIONS==='true' && process.env.RUNNER_ENVIRONMENT==='github-hosted' &&
  process.env.RUNNER_OS==='Linux' && process.env.GITHUB_REPOSITORY==='wowo515151/crystal-developer' &&
  process.env.GITHUB_REF==='refs/heads/main' && process.env.GITHUB_RUN_ATTEMPT==='1' &&
  process.env.GITHUB_WORKFLOW_REF==='wowo515151/crystal-developer/.github/workflows/hosted-owned-chain-b-replay.yml@refs/heads/main' &&
  /^[0-9a-f]{40}$/.test(expected) && process.env.GITHUB_SHA===expected &&
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(probe) &&
  process.version==='v24.22.3' && process.env.ImageVersion==='20261129.29.1','HOST_IDENTITY');
check(execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()===expected,'HEAD');
const profilePath='solver-pipeline/hosted-owned-chain-b-replay/profile.json';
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
const prefix='owned-b-replay-', temp=mkdtempSync(join(process.env.RUNNER_TEMP,prefix));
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
  const text=id=>el(id).textContent;
  const wait=async predicate=>{
    const end=performance.now()+60000;
    while(!predicate()){check(performance.now()<end,'UI_TIMEOUT');await new Promise(r=>setTimeout(r,25));}
  };
  await wait(()=>document.getElementById('workbench-chain-b-runtime')?.textContent.includes('host provisioned') &&
    document.getElementById('workbench-chain-f-status')?.textContent.startsWith('Source studies loaded.'));
  check(text('project-state').startsWith('No project open.'),'INITIAL');
  el('molecule-query').value='1';el('molecule-search').click();
  await wait(()=>el('molecule-result').options.length===1&&!el('molecule-search').disabled);
  el('molecule-result').value='1';el('molecule-result').dispatchEvent(new Event('change'));el('molecule-load').click();
  await wait(()=>!el('chain-a-use').disabled);el('chain-a-use').click();
  const b=name=>el('workbench-chain-b-'+name), bt=name=>b(name).textContent;
  await wait(()=>b('cid').options.length===1);
  b('cid').value='1';b('use').click();b('prepare').click();
  await wait(()=>!b('run').disabled);
  b('run').click();await wait(()=>bt('status').startsWith('Ensemble retained.')||bt('status').startsWith('Run unavailable:'));
  check(bt('status').startsWith('Ensemble retained.'),'FIRST_RUN');
  b('export-project').click();const original=b('project').value;
  const first=JSON.parse(original).revisions.at(-1).document.authoredRecords[0].result;
  check(first.outputs[0].artifact.value.outcome==='sampled-candidates','FIRST_CANDIDATES');
  el('title').value='Authored B retained replay';el('create').click();
  await wait(()=>text('project-state').includes('indexeddb')&&text('project-state').includes('revision 1'));
  const id=el('project-id').value;
  b('save-evidence').click();await wait(()=>text('project-state').includes('revision 2'));
  el('inspect-chain-evidence').click();await wait(()=>el('retained-chain-select').options.length===1);
  const record=JSON.parse(text('retained-chain-data'))[0];
  check(record.owner==='chain-b'&&record.trust==='integrity-checked-untrusted','SAVED_RECORD');
  el('show-chain-package').click();await wait(()=>el('retained-chain-package').value.length>0);
  const savedProject=JSON.parse(el('retained-chain-package').value).entries.find(e=>e.id==='project').data;
  check(savedProject===original,'SAVED_PROJECT');
  b('project').value=savedProject;b('inspect').click();
  await wait(()=>bt('status').startsWith('Imported evidence inspected.'));
  check(b('save-evidence').disabled&&b('run-replay').disabled,'INERT_IMPORT');
  const prior=bt('result-summary');
  b('load-replay').click();await wait(()=>bt('replay-status').startsWith('Source and parameters checked'));
  check(!b('prepare-replay').disabled&&b('run-replay').disabled,'SELECT_ONLY');
  const preview=JSON.parse(bt('replay-preview'));
  check(preview.dependencies.included.includes('captured-sdf')&&
    preview.dependencies.referenceOnly[0].version==='9.26.0','DEPENDENCY_PREVIEW');
  b('prepare-replay').click();await wait(()=>bt('replay-status').startsWith('Fresh request prepared.'));
  check(!b('run-replay').disabled&&b('save-evidence').disabled,'PREPARE_ONLY');
  const {capturedChainBBrowserSnapshot:pool}=await import('/crystal-developer/dataviewer/solvers/adapters/chain-b-captured-browser-host.mjs');
  // Observe and forward the actual fixed worker dispatch in the same turn.
  // Polling the pool can miss a short computation. This wrapper does not
  // replace the worker, its input, or its response.
  const post=Worker.prototype.postMessage;
  let dispatch=null;
  Worker.prototype.postMessage=function(...args){
    const answer=Reflect.apply(post,this,args);
    if(!dispatch && args[0]?.type==='run' && args[0]?.request?.version===1){
      dispatch={before:pool(),after:null};
      queueMicrotask(()=>{b('cancel').click();dispatch.after=pool();});
    }
    return answer;
  };
  try{
    b('run-replay').click();
    await wait(()=>dispatch!==null||bt('status').startsWith('Replay unavailable:'));
    check(dispatch && dispatch.before.busy>0 && dispatch.after?.busy>0,
      'REPLAY_DISPATCH_'+bt('status').replace(/[^A-Za-z0-9_]/g,'').slice(0,80));
  }finally{Worker.prototype.postMessage=post;}
  await wait(()=>pool().busy===0);
  check(bt('result-summary')===prior&&b('save-evidence').disabled,'CANCEL_PRESERVES_IMPORT');
  b('export-project').click();check(b('project').value===original,'CANCEL_PRESERVES_EXPORT');
  b('run-replay').click();await wait(()=>bt('status').startsWith('Fresh result retained.')||bt('status').startsWith('Replay unavailable:'));
  check(bt('status').startsWith('Fresh result retained.'),'FRESH_RUN');
  const comparison=JSON.parse(bt('replay-comparison'));
  check(comparison.comparison==='exact-binding-match'&&comparison.old.artifactSHA256===first.outputs[0].artifact.sha256&&
    comparison.old.definitionSHA256===first.definitionSHA256&&comparison.old.inputsSHA256===first.inputsSHA256,'MATCH');
  b('save-evidence').click();await wait(()=>text('project-state').includes('revision 3'));
  el('inspect-b-replay').click();await wait(()=>text('retained-b-replay').startsWith('['));
  const receipts=JSON.parse(text('retained-b-replay'));
  check(receipts.length===1&&receipts[0].trust==='integrity-checked-untrusted'&&
    receipts[0].originalRecordSHA256===record.sha256&&receipts[0].lineage.comparison==='exact-binding-match','LINEAGE');
  b('export-project').click();const fresh=b('project').value;
  check(fresh!==original,'FRESH_PORTABLE');
  el('export-chain-project-text').click();await wait(()=>el('retained-project-text').value.length>0);
  const revisions=JSON.parse(el('retained-project-text').value).revisions;
  check(revisions[1].document.authoredRecords[0].sha256===record.sha256 &&
    revisions.at(-1).document.authoredRecords.filter(r=>r.kind==='retained-chain-evidence').length===2,'HISTORY_RETAINED');
  check(globalThis.__bReplayCalls.length===1,'NO_REFETCH');
  const damaged=JSON.parse(original);damaged.revisions.at(-1).document.authoredRecords[0].result.outputs[0].artifact.value.selectedSeed=99;
  const {readCapturedChainBReplay}=await import('/crystal-developer/packages/chains/src/chain-b-replay.js');
  const rejects=async work=>{try{await work();return false;}catch{return true;}};
  check(await rejects(()=>readCapturedChainBReplay(JSON.stringify(damaged))),'TAMPER');
  const {saveChainBReplay,readChainBReplaySource}=await import('/crystal-developer/apps/headless/src/chain-b-replay.js');
  const {NativeIndexedDbProjectBackend}=await import('/crystal-developer/packages/projects/src/native-indexeddb.js');
  const {createOwnedProjectStore}=await import('/crystal-developer/packages/projects/src/owned-project-contracts.js');
  const {WorkbenchProjectSession}=await import('/crystal-developer/apps/headless/src/project-session.js');
  const {sha256Text}=await import('/crystal-developer/packages/chains/src/sha256.js');
  const backend=new NativeIndexedDbProjectBackend();
  try{
    const store=createOwnedProjectStore(backend,{hash:sha256Text,timestamp:()=>new Date().toISOString()});
    const state=await store.open(id);
    const session=await WorkbenchProjectSession.open(store,id,state.project.title,state.project.revisions.at(-1).document);
    const source=await readChainBReplaySource(session,3,record.sha256);
    check(await rejects(()=>readChainBReplaySource(session,2,record.sha256))&&
      await rejects(()=>saveChainBReplay(session,3,source,first,()=>true)),'STALE_FORGED');
  }finally{await backend.close();}
  return {id,original,fresh,comparison,receiptSHA256:receipts[0].sha256,providerCalls:globalThis.__bReplayCalls.length,
    dispatch, pool:pool(),source:'authored water V2000; mocked provider response'};
}

try{
  const manifest=join(temp,'manifest.json');
  writeFileSync(manifest,JSON.stringify({schema:1,packages:[spec]}));
  const staged=await stageSolverPackages(resolve('.'),manifest);
  check(staged.packages[0].archiveSHA256==='e0f1a844efa178e4000ecf22c88006fff55cc19e1ef374ccf8180fbf5bb946f2','ARCHIVE');
  const built=buildOwnedWorkbench(join(temp,'build'));
  const {routes,files}=verifyOwnedWorkbenchBuild(built.output,built.manifestSHA256);
  const js='text/javascript; charset=utf-8';
  for(const name of ['openchemlib.js','resources.json'])
    routes.set('/crystal-developer/assets/solvers/'+name,{type:name.endsWith('.json')?'application/json':js,body:readFileSync(join(assets,name))});
  routes.set('/crystal-developer/assets/solvers/chain-b-captured-worker.mjs',{type:js,body:readFileSync('scripts/chain-b-captured-browser-worker.mjs')});
  routes.set('/crystal-developer/assets/solvers/chain-b-runtime.json',{type:'application/json',body:readFileSync('scripts/chain-b-runtime-identity.json')});
  const policy="default-src 'self'; script-src 'self'; connect-src 'self' https://pubchem.ncbi.nlm.nih.gov https://www.crystallography.net https://nomad-lab.eu; style-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
  server=createServer((req,res)=>{
    const address=server.address(), host=address&&typeof address==='object'?'127.0.0.1:'+address.port:'';
    const route=req.headers.host===host&&['GET','HEAD'].includes(req.method)&&routes.get(req.url);
    res.writeHead(route?200:404,{'Content-Type':route?route.type:'text/plain; charset=utf-8',
      'Content-Security-Policy':policy,'X-Content-Type-Options':'nosniff','Cache-Control':'no-store'});
    res.end(route&&req.method==='GET'?route.body:undefined);
  });
  defaultServer=createChainBServer();
  const listen=s=>new Promise((yes,no)=>{s.once('error',no);s.listen(0,'127.0.0.1',()=>yes(s.address().port));});
  const port=await listen(server), defaultPort=await listen(defaultServer);
  const url='http://127.0.0.1:'+port+'/crystal-developer/';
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
  await navigate('http://127.0.0.1:'+defaultPort+'/');
  const unavailable=await evaluate(async()=>{
    const end=performance.now()+10000;
    while(!document.getElementById('runtime')?.textContent.startsWith('Run unavailable:')){
      if(performance.now()>end)throw Error('DEFAULT_PROBE');await new Promise(r=>setTimeout(r,25));
    }
    return {status:document.getElementById('runtime').textContent,runDisabled:document.getElementById('run').disabled};
  });
  check(unavailable.runDisabled,'DEFAULT_UNAVAILABLE');
  const original=browserResult.original, request={version:1,project:original};
  const sdk=await replayNativeCapturedChainB(request);
  const envelope=JSON.stringify({protocolVersion:1,requestId:'chain-b-replay-agent',method:'studies.replayCapturedChainB',arguments:[request]});
  const agent=JSON.parse(await dispatchCapturedChainBAgent(envelope));
  check(agent.ok&&agent.value.trust==='native-produced','AGENT');
  const cliProcess=spawnSync(process.execPath,['apps/headless/commands/chain-b-captured.mjs'],{input:envelope,timeout:90000,maxBuffer:1046528});
  check(!cliProcess.error&&cliProcess.status===0,'CLI_EXIT');
  const cli=JSON.parse(cliProcess.stdout.toString('utf8'));
  check(cli.ok&&cli.value.trust==='native-produced','CLI');
  for(const value of [sdk,agent.value,cli.value]){
    check(value.lineage.comparison==='exact-binding-match' &&
      value.lineage.originalRecordSHA256===browserResult.comparison.originalRecordSHA256 &&
      value.lineage.next.artifactSHA256===browserResult.comparison.next.artifactSHA256,'NATIVE_BINDING');
  }
  const abort=new AbortController();abort.abort();
  let rejected=false;try{await replayNativeCapturedChainB(request,abort.signal);}catch(e){rejected=e.code==='CANCELLED';}
  check(rejected,'PREABORT');
  const bad=JSON.parse(await dispatchCapturedChainBAgent(JSON.stringify({protocolVersion:1,requestId:'invalid',
    method:'studies.replayCapturedChainB',arguments:[{...request,extra:true}]})));
  check(!bad.ok&&bad.error.code==='VALIDATION_FAILED','CLOSED_REQUEST');
  report={sourceCommit:expected,runId:process.env.GITHUB_RUN_ID,probe,profileSHA256:sha(readFileSync(profilePath)),
    buildManifestSHA256:built.manifestSHA256,buildFiles:files,browserResult:browserResult,unavailable,sdk,agent:agent.value,cli:cli.value,
    scope:'Authored water, mocked capture only; explicit fresh fixed-host replay and retained lineage. No live-source rights or physical qualification.'};
}catch(e){failure=e;console.error('OWNED_CHAIN_B_REPLAY_PRIMARY='+String(e?.message??e).replace(/[^A-Za-z0-9_ -]/g,'').slice(0,160));}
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
console.log('OWNED_CHAIN_B_REPLAY_CLEANUP='+JSON.stringify(cleanup));
if(failure||!Object.values(cleanup).every(Boolean)){
  console.log('OWNED_CHAIN_B_REPLAY_FAILURE='+JSON.stringify({sourceCommit:expected,runId:process.env.GITHUB_RUN_ID,
    primary:String(failure?.message??'CLEANUP').replace(/[^A-Za-z0-9_ -]/g,'').slice(0,160),cleanup}));
  process.exitCode=1;
}else console.log('OWNED_CHAIN_B_REPLAY_RESULT='+JSON.stringify({...report,cleanup}));
