import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync,writeFileSync} from 'node:fs';
import {cpus,totalmem} from 'node:os';
import {assertHostedEnvironment} from './acquisition.mjs';
import {assertNoRootExtensions} from './bootstrap-policy.mjs';

assertHostedEnvironment();assertNoRootExtensions(process.cwd());
assert.equal(process.env.DATAVIEWER_READINESS_BOUND,'true');
const origin='https://wowo515151.github.io/crystal-developer/';
const sha=b=>createHash('sha256').update(b).digest('hex');
const canonical=v=>Array.isArray(v)?'['+v.map(canonical).join(',')+']':v&&typeof v==='object'
  ?'{'+Object.keys(v).sort().map(k=>JSON.stringify(k)+':'+canonical(v[k])).join(',')+'}':JSON.stringify(v);
const snapshot='f9e0a3309f0000d5de1ec9e49c93963109ea45e63f451103f8f6595d2eabf7f5';
const base='data-packs/packs/real_v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955/';
const selected={record:'JVASP-5',phaseId:'jarvis:v11:'+snapshot+':JVASP-5:phase',
  structureId:'jarvis:v11:'+snapshot+':JVASP-5:structure',structureSHA256:'2ed9119234f45920df542c72d2d4b3d4013879f32905374c6e1635d4d292ec60',
  manifestSHA256:'1a347d14de82845259eda5091a8dca05232888c6291fa7b070728703a40b79f3',
  shard:base+'structures/structures_000_bb9b5e88b383c3fc.json',
  shardSHA256:'bb9b5e88b383c3fc3dbf77713ec12a29ada764d2484dc906c855097cb81c1dd1'};
const report={schema:1,state:'running',verifierCommit:process.env.GITHUB_SHA,verifierRun:process.env.GITHUB_RUN_ID,
  target:{run:'51440325522',commit:'e30a1204735b954ab3e319a6eb49501094c76a78',artifact:'17708556861',
    releaseSHA256:'2521393fa3d2db11b7e9379aec5571200719fa8932da7791d5670ee785bcc53e',
    inventorySHA256:'0523240f8dad9027fbf5903f41ce779c9fdce8c844c2844b92f44a0a23a9f976'},
  selection:selected,profile:{engine:'hosted-chromium',viewport:{width:1440,height:1000},
    logicalCPUs:cpus().length,hostMemoryBytes:totalmem(),throttling:'none',
    cache:'fresh context then same-context normal navigation; IndexedDB and HTTP cache retained; no request interception'},
  limitations:['One source-computed JARVIS geometry, no scientific solver or property qualification.',
    'Host-observed milestones include browser-driver overhead. Browser-local disposable project writes only.',
    'ResourceTiming and Playwright sizes may omit worker details or show cache zeros. JS heap is not browser-process memory.',
    'No physical-device equivalence or graphics performance qualification.'],passes:{}};
const save=()=>{mkdirSync('jarvis-readiness-evidence',{recursive:true});
  writeFileSync('jarvis-readiness-evidence/readiness.json',JSON.stringify(report,null,2)+'\n');};
let browser,context,phase='metadata';
async function fetchBytes(relative,limit,digest){
  assert.match(relative,/^(?:[A-Za-z0-9_@+.-]+\/)*[A-Za-z0-9_@+.-]+$/);
  assert.ok(relative.split('/').every(p=>p!=='.'&&p!=='..'&&!p.startsWith('.')));
  const url=new URL(relative,origin);assert.ok(url.href.startsWith(origin));
  const res=await fetch(url,{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(45000)});
  assert.equal(res.status,200);assert.equal(res.url,url.href);
  const chunks=[];let size=0;for await(const c of res.body){size+=c.length;assert.ok(size<=limit);chunks.push(c);}
  const bytes=Buffer.concat(chunks);assert.equal(sha(bytes),digest);return bytes;
}
async function bind(){
  const release=JSON.parse(await fetchBytes('site-release.json',8<<20,report.target.releaseSHA256));
  const inventory=JSON.parse(await fetchBytes('site-inventory.json',8<<20,report.target.inventorySHA256));
  for(const item of [release,inventory]){assert.equal(item.source.commit,report.target.commit);
    assert.equal(item.source.workflowRunId,report.target.run);}
  assert.equal(release.routes.workbench,'workbench.html');assert.equal(release.nativeBuild.profile,'r1');
  assert.equal(inventory.files.length+1,965);
  return new Map(inventory.files.map(f=>[f.path,f]));
}
try{
  save();const files=await bind();
  for(const [p,digest] of [[base+'manifest.json',selected.manifestSHA256],[selected.shard,selected.shardSHA256]]){
    const f=files.get(p);assert.ok(f&&f.bytes<=4<<20);assert.equal(f.sha256,digest);
    const bytes=await fetchBytes(p,f.bytes,digest);assert.equal(bytes.length,f.bytes);
    if(p===selected.shard){const rows=JSON.parse(bytes);assert.equal(rows.length,28);
      const row=rows.find(s=>s.id===selected.structureId);assert.ok(row);assert.equal(row.phaseId,selected.phaseId);
      assert.equal(sha(canonical(row)),selected.structureSHA256);assert.equal(row.provenance.sources[0].originalRecord,selected.record);}
  }
  phase='browser-launch';const {chromium}=await import('playwright');browser=await chromium.launch({headless:true});
  report.browserVersion=browser.version();context=await browser.newContext({viewport:report.profile.viewport,serviceWorkers:'block'});
  const page=await context.newPage();page.setDefaultTimeout(60000);
  const requests=[],pending=[];let external=0,failures=0,pageErrors=0;
  context.on('request',request=>{const url=request.url();if(!url.startsWith(origin)&&!url.startsWith('blob:')&&!url.startsWith('data:'))external++;
    if(requests.length>=2000){failures++;return;}requests.push({request,state:'pending',sizes:null});});
  context.on('requestfinished',request=>{const item=requests.find(x=>x.request===request);if(!item)return;
    item.state='finished';pending.push(request.sizes().then(s=>{if(Object.values(s).every(v=>Number.isFinite(v)&&v>=0))item.sizes=s;}).catch(()=>{}));});
  context.on('requestfailed',()=>{failures++;});page.on('pageerror',()=>{pageErrors++;});
  for(const temperature of ['cold','warm']){
    phase=temperature+'-navigation';const first=requests.length,start=performance.now();
    const pass=report.passes[temperature]={state:'running',milestonesMs:{}};const mark=name=>{pass.milestonesMs[name]=performance.now()-start;};save();
    const nav=await page.goto(new URL('workbench.html?mode=standalone&profile=r1',origin).href,{waitUntil:'domcontentloaded'});
    assert.equal(nav?.status(),200);mark('domContentLoaded');
    await page.locator('#source-pane textarea:visible:not([readonly]):not([disabled])').first().waitFor();mark('shellEditable');
    await page.waitForFunction(()=>window.crystalWorkbench?.snapshot.ready&&!window.crystalWorkbench.snapshot.busy);mark('sessionReady');
    phase=temperature+'-catalogue';
    const value=JSON.stringify([selected.phaseId,selected.structureId,null]);
    await page.waitForFunction(value=>[...document.querySelectorAll('#shared-material-study-choice option')].some(o=>o.value===value),value);
    mark('exactChoiceReady');
    await page.locator('#shared-material-study-choice').selectOption(value);
    await page.getByRole('button',{name:'Save source binding',exact:true}).click();
    const saved=page.getByTestId('saved-shared-material-study').filter({hasText:selected.phaseId});
    await saved.waitFor({state:'attached'});mark('bindingSaved');
    await saved.locator('summary').first().click();
    phase=temperature+'-inspection';await saved.getByRole('button',{name:'Inspect exact registered structure',exact:true}).click();
    const inspection=saved.getByLabel('Source-computed periodic structure inspection');await inspection.waitFor();
    assert.ok((await inspection.textContent()).includes(selected.structureId));assert.ok((await inspection.textContent()).includes(selected.record));
    mark('structureInspectionReady');
    const binding=await page.evaluate(id=>{const studies=window.crystalWorkbench.snapshot.project.sharedMaterialStudies;
      const matches=studies.filter(s=>s.material?.structureId===id);if(matches.length!==1)return null;
      const s=matches[0];return {version:s.version,structureSHA256:s.material.structureSHA256,
        sourceRecordIds:s.material.sourceRecordIds.structure,manifestSHA256:s.pack.manifestSHA256,bindingSHA256:s.bindingSHA256};},selected.structureId);
    assert.ok(binding);assert.equal(binding.version,1);assert.equal(binding.structureSHA256,selected.structureSHA256);
    assert.equal(binding.manifestSHA256,selected.manifestSHA256);assert.ok(binding.sourceRecordIds.includes(selected.record));
    pass.binding=binding;
    phase=temperature+'-observation';await page.waitForLoadState('networkidle',{timeout:30000});await Promise.all(pending);
    const timing=await page.evaluate(()=>({heap:performance.memory?{usedJSHeapSize:performance.memory.usedJSHeapSize,
      totalJSHeapSize:performance.memory.totalJSHeapSize,jsHeapSizeLimit:performance.memory.jsHeapSizeLimit}:null,
      resources:performance.getEntriesByType('resource').slice(0,2000).map(e=>({transfer:e.transferSize,encoded:e.encodedBodySize,decoded:e.decodedBodySize}))}));
    const recent=requests.slice(first),known=recent.filter(r=>r.sizes);
    pass.transfer={requests:recent.length,sizeKnown:known.length,sizeUnknown:recent.length-known.length,
      responseBodyBytes:known.reduce((n,r)=>n+r.sizes.responseBodySize,0),resourceEntries:timing.resources.length,
      resourceTransferBytes:timing.resources.reduce((n,r)=>n+r.transfer,0),
      resourceEncodedBytes:timing.resources.reduce((n,r)=>n+r.encoded,0),resourceDecodedBytes:timing.resources.reduce((n,r)=>n+r.decoded,0)};
    pass.heap=timing.heap;pass.browserProcessMemoryBytes=null;assert.equal(external,0);assert.equal(failures,0);assert.equal(pageErrors,0);
    pass.state='passed';save();
  }
  phase='cleanup';await page.evaluate(()=>window.crystalWorkbench.dispose());await context.close();context=undefined;
  await browser.close();browser=undefined;phase='final-origin-binding';await bind();
  report.cleanup='closed';report.state='passed';save();
}catch{report.state='failed';report.failedPhase=phase;save();process.exitCode=1;}
finally{try{if(context)await context.close();}catch{report.cleanupFailure=true;}
  try{if(browser)await browser.close();}catch{report.cleanupFailure=true;}save();}
