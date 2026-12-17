import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createOwnedProjectStore, ownedProjectSchemaPins, validateOwnedDiagnostic as diagnostic,
  validateOwnedArtifactSummary as artifact } from '../../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../../packages/projects/src/store.ts';
import { canonical } from '../../packages/imports/src/json.ts';
import { ResearchImportStaging } from '../../apps/headless/src/research-import-staging.ts';
import { createProjectResearchPackage, restoreProjectResearchPackageInert } from '../../apps/headless/src/project-research-package.ts';

const sha = text => createHash('sha256').update(text,'utf8').digest('hex');
const hash = async text => sha(text);
const provenance = {origin:'synthetic_fixture',extraction:'derived',review:'unreviewed',phaseMatch:'unresolved',
  sources:[{id:'source:schinke',originalRecord:'Table I',snapshotVersion:'transcription-2026-12-16',snapshotHash:'389ef27141199f7309882ae6838bc2ea5f19399d62e166a57006fa78e823ebd6',
    license:'CC BY 3.0 Unported',retrievedAt:'retained reference',url:null,doi:'10.1063/1.4923379'}],
  methodId:'inspection:inert',methodVersion:'1',inputIds:[],limitations:['Synthetic inspection metadata; no calculation performed.']};
const diag = {code:'INERT_REFERENCE',severity:'info',message:'Reference inspection only',evidenceIds:[],sourceRevision:1,line:1,column:1,path:''};
const summary = {id:'artifact:reference',runId:'run:inspection',kind:'json',name:'Inert reference metadata',
  status:'partial',hash:'b'.repeat(64),bytes:0,mediaType:'application/json',provenance};
test('diagnostic and artifact schemas enforce structural boundaries', () => {
  assert.equal(diagnostic(diag),true); assert.equal(artifact(summary),true);
  for(const change of [{code:'A'},{code:'aB'},{severity:'fatal'},{message:''},{message:'😀'.repeat(4097)},
    {path:'x'.repeat(513)},{sourceRevision:-1},{line:0},{column:0.5},{evidenceIds:Array(65).fill('id')},{extra:1},{path:null}])
    assert.equal(diagnostic({...diag,...change}),false,JSON.stringify(Object.keys(change)));
  assert.equal(diagnostic({...diag,message:'😀'.repeat(4096)}),true);
  assert.equal(diagnostic({code:'AB',severity:'warning',message:'x',evidenceIds:[]}),true);
  const p = change => artifact({...summary,provenance:{...provenance,...change}});
  for(const change of [{origin:'measured'},{phaseMatch:'unknown'},{sources:Array(257).fill(provenance.sources[0])},
    {inputIds:Array(10001).fill('id')},{limitations:['']},{methodVersion:'😀'.repeat(129)}])
    assert.equal(p(change),false);
  const r=provenance.sources[0];
  for(const change of [{url:'ftp://x'},{doi:''},{retrievedAt:''},{snapshotHash:'BAD'},{extra:1}])
    assert.equal(p({sources:[{...r,...change}]}),false);
  const {url,doi,...minimal}=r;
  assert.equal(p({sources:[minimal,{...r,url:'https://',doi:null}]}),true);
  for(const change of [{kind:'unknown'},{status:'unknown'},{bytes:-1},{bytes:Number.MAX_SAFE_INTEGER+1},
    {mediaType:''},{name:'😀'.repeat(257)},{extra:true},{provenance:null}]) assert.equal(artifact({...summary,...change}),false);
});

test('owned inert package staging restores exact reference history without execution', async t => {
  const bytes=readFileSync(new URL('../../solar-reference/schinke-2015-silicon-alpha-table-i.json',import.meta.url));
  assert.equal(createHash('sha256').update(bytes).digest('hex'),'389ef27141199f7309882ae6838bc2ea5f19399d62e166a57006fa78e823ebd6');
  const reference=JSON.parse(bytes), inputs={costScenarios:{inspection:{reference,physicalSpecimenId:null,measuredToComputedJoin:null}}};
  const sourceText='// Inert reference inspection; no calculation or compiler execution.\n';
  const doc={source:{documentId:'doc:inspection',revision:1,source:sourceText,hash:sha(sourceText)},
    input:{revision:1,schemaId:'urn:crystal:v1:JsonRecord',schemaVersion:'1',schemaHash:ownedProjectSchemaPins.JsonRecord,
      inputs,hash:sha(JSON.stringify(inputs))},packs:[],priceOverrides:{},authoredRecords:[],preferences:{}};
  const services={hash,timestamp:()=> '2026-12-17T00:00:00.000Z'};
  const original=createOwnedProjectStore(new MemoryProjectBackend(),services);
  await original.create('project:original','Inert reference inspection',doc);
  await original.save('project:original',1,{...doc,preferences:{view:'table'}});
  const value={reference,inspection:'Synthetic reference metadata; no calculation performed.'};
  const payload={format:'json',kind:'json',value,rowType:'generic',source:doc.source,provenance};
  const artifactSummary={...summary,hash:sha(canonical(payload)),bytes:Buffer.byteLength(canonical(value))};
  const budget={sourceBytes:262144,inputBytes:2097152,rpcBytes:1048576,guestHeapBytes:1048576,guestStackBytes:65536,
    pendingCalls:1,logEvents:10,logBytes:1024,wallTimeMs:1000,compileTimeMs:1000,artifactBytes:1048576,nativeWorkers:1};
  const manifest={schema:1,runId:summary.runId,state:'failed',sourceHash:doc.source.hash,inputHash:doc.input.hash,
    emittedHash:null,releaseId:'inspection:synthetic',versions:{sdk:'inspection',compiler:null,runtime:null,algorithms:[]},
    seed:0,budget,packs:[],models:[],scenarios:[],coverage:{inspection:'synthetic metadata only; no calculation'},diagnostics:[diag],
    artifacts:[{id:artifactSummary.id,hash:artifactSummary.hash,bytes:artifactSummary.bytes,status:artifactSummary.status}]};
  await original.finalize('project:original',2,{runId:summary.runId,projectRevision:2,source:doc.source,input:doc.input,packs:[],
    state:'failed',emittedJavaScript:null,manifest,artifacts:[artifactSummary]});
  const before=await original.export('project:original');
  const sealed=await createProjectResearchPackage(original,'project:original',
    {packageId:'package:inspection',createdAt:services.timestamp(),producer:{id:'inspection:owned',version:'1'}},hash,
    async run=>({runId:run.runId,events:{status:'unavailable',reason:'not-retained'},artifacts:[{
      artifactId:artifactSummary.id,status:'retained',summary:artifactSummary,source:doc.source,format:'json',kind:'json',
      rowType:'generic',provenance,value,durability:'memory'}]}));
  const target=createOwnedProjectStore(new MemoryProjectBackend(),services);
  let restores=0;
  const staging=new ResearchImportStaging(hash,async(text,id,signal)=>{
    restores++;
    const r=await restoreProjectResearchPackageInert(target,text,{newProjectId:id,packs:doc.packs,input:doc.input,signal},hash,null);
    return {projectId:r.state.project.id,revision:r.state.project.revision,imported:true,executed:false,activeProjectUnchanged:true,
      replayPerformed:false,scientificQualification:'not-assessed',replayBlockers:r.replayBlockers,
      missingDependencyCount:r.missingDependencies.length,durability:r.state.durability,unsaved:r.state.unsaved,warning:r.state.warning??null};
  },()=> 'handle:inspection',()=>0);
  function stage(digest) {
    const h=staging.stageImport({format:'crystal-research-package',version:1,bytes:Buffer.byteLength(sealed.text),sha256:digest});
    for(let offset=0;offset<sealed.text.length;offset+=h.maxChunkUTF16)
      staging.writeImportChunk({handle:h.handle,offsetUTF16:offset,text:sealed.text.slice(offset,offset+h.maxChunkUTF16)});
    return h.handle;
  }
  const bad=stage('0'.repeat(64));
  await assert.rejects(staging.importResearchPackage({handle:bad,newProjectId:'project:bad'}),{code:'VALIDATION_FAILED'});
  assert.equal(restores,0);
  await assert.rejects(target.open('project:bad'),{code:'NOT_FOUND'});
  const handle=stage(sha(sealed.text));
  const result=await staging.importResearchPackage({handle,newProjectId:'project:restored'});
  assert.equal(restores,1); assert.equal(result.executed,false); assert.equal(result.replayPerformed,false);
  assert.equal(result.scientificQualification,'not-assessed'); assert.equal(result.transferSHA256,sha(sealed.text));
  const reopened=(await target.open('project:restored')).project;
  const expected=JSON.parse(before);
  assert.deepEqual(reopened,{...expected,id:'project:restored'});
  assert.equal(reopened.revisions[1].document.input.inputs.costScenarios.inspection.reference.context.fundamentalGapEV,null);
  assert.equal(reopened.runs[0].artifacts[0].hash,sha(canonical(payload)));
  const entry=sealed.manifest.entries.find(e=>e.kind==='artifact-data'&&e.availability==='included');
  assert.ok(entry); assert.notEqual(entry.sha256,artifactSummary.hash);
  assert.deepEqual(JSON.parse(entry.data).value,value);
  t.diagnostic(JSON.stringify({sourceHash:doc.source.hash,inputHash:doc.input.hash,
    referenceSha256:createHash('sha256').update(bytes).digest('hex'),artifactPayloadHash:artifactSummary.hash,
    packageEntryHash:entry.sha256,transferHash:result.transferSHA256,revision:result.revision,
    missingDependencyCount:result.missingDependencyCount,executed:result.executed,replayPerformed:result.replayPerformed}));
  assert.equal(await original.export('project:original'),before);
  await assert.rejects(staging.importResearchPackage({handle:stage(sha(sealed.text)),newProjectId:'project:restored'}),{code:'REVISION_CONFLICT'});
  assert.deepEqual((await target.open('project:restored')).project,reopened);
  staging.close();
});

