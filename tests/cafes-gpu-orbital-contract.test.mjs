import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { validateGpuJsQh9OrbitalBatch, checkGpuJsQh9OrbitalReference } from '../dataviewer/solvers/adapters/gpujs-qh9-orbital-host.mjs';
import { runCafesQh9OrbitalGpuJs } from '../dataviewer/solvers/adapters/cafes-qh9-orbital-gpujs-adapter.mjs';
import { planCafesQh9GpuOrbital, cafesQh9GpuOrbitalOperator } from '../packages/chains/src/cafes-qh9-gpu-orbital-study.ts';
import { dispatchCafesQh9GpuOrbitalAgent } from '../packages/sdk/src/cafes-qh9-gpu-orbital-agent.mjs';
import { getSolver, publicSolverList } from '../dataviewer/solvers/registry.mjs';
import { createCafesDerivedField } from '../packages/data/src/cafes-derived-field.mjs';
import { verifyCafesQh9GpuPagesProfile } from '../scripts/verify-cafes-qh9-gpujs-pages-profile.mjs';
import { validateSolverResult } from '../dataviewer/solvers/adapter-contract.mjs';
import { compareCafesQh9BenchmarkFields, loadCafesQh9DeploymentEvidence, normalizeCafesQh9BenchmarkSelection,
  summarizeCafesGpuAdapterMetadata } from '../dataviewer/solvers/adapters/cafes-qh9-benchmark-evidence.mjs';

const source = { aoConvention:'qh9', geometryFrameSHA256:'1'.repeat(64), moleculeId:'qm9_000001',
  sampleId:'qm9_000001:frame-000217', shardSHA256:'2'.repeat(64), sourceIndex:3 };
const batch = { rows:[[1,2],[0.5,-1]], coefficients:[2,-3], source };

test('fixed projection contract keeps exact CAFES frame, basis convention and MO identity', () => {
  const value = validateGpuJsQh9OrbitalBatch(batch);
  assert.deepEqual(value.source,source);
  assert.equal(value.rows.length,2);
  assert.throws(()=>validateGpuJsQh9OrbitalBatch({...batch,source:{...source,sourceIndex:0}}),{code:'GPUJS_INPUT'});
  assert.throws(()=>validateGpuJsQh9OrbitalBatch({...batch,source:{...source,geometryFrameSHA256:'bad'}}),{code:'GPUJS_INPUT'});
  assert.throws(()=>validateGpuJsQh9OrbitalBatch({...batch,rows:[[1],[2]]}),{code:'GPUJS_INPUT'});
  assert.throws(()=>validateGpuJsQh9OrbitalBatch({...batch,rows:[[1,Infinity],[2,3]]}),{code:'GPUJS_INPUT'});
  const sparseRows = new Array(2); sparseRows[0]=[1,2];
  const sparseRow = new Array(2); sparseRow[0]=1;
  assert.throws(()=>validateGpuJsQh9OrbitalBatch({...batch,rows:sparseRows}),{code:'GPUJS_INPUT'});
  assert.throws(()=>validateGpuJsQh9OrbitalBatch({...batch,rows:[sparseRow]}),{code:'GPUJS_INPUT'});
  assert.throws(()=>validateGpuJsQh9OrbitalBatch({...batch,extra:'kernel'}),{code:'GPUJS_INPUT'});
});

test('f32 output is checked against the existing CPU orbital contraction bound', () => {
  assert.equal(checkGpuJsQh9OrbitalReference(batch.rows,batch.coefficients,[-4,4]),0);
  assert.throws(()=>checkGpuJsQh9OrbitalReference(batch.rows,batch.coefficients,[-4.1,4]),{code:'GPUJS_REFERENCE'});
  assert.throws(()=>checkGpuJsQh9OrbitalReference(batch.rows,batch.coefficients,[-4]),{code:'GPUJS_RESULT'});
  assert.throws(()=>checkGpuJsQh9OrbitalReference([[1]],[1],new Array(1)),{code:'GPUJS_RESULT'});
});

test('typed chain plans only a pinned sample and source MO selection', async () => {
  const plan=await planCafesQh9GpuOrbital({sampleId:source.sampleId,sourceIndex:3,sampleIndices:[0,19]});
  assert.equal(plan.definition.nodes[0].operator,'cafes-qh9-rhf-mo-gpujs@1');
  assert.equal(plan.order.join(','),'project');
  assert.equal(plan.inputs.selection.sampleId,source.sampleId);
  assert.equal(cafesQh9GpuOrbitalOperator['cafes-qh9-rhf-mo-gpujs@1'].output,'cafes-qh9-rhf-mo-field@1');
  for(const invalid of [
    {sampleId:'https://invalid',sourceIndex:3,sampleIndices:[0]},
    {sampleId:source.sampleId,sourceIndex:0,sampleIndices:[0]},
    {sampleId:source.sampleId,sourceIndex:3,sampleIndices:[35000]},
    {sampleId:source.sampleId,sourceIndex:3,sampleIndices:[0,0]},
    {sampleId:source.sampleId,sourceIndex:3,sampleIndices:new Array(1)},
    {sampleId:source.sampleId,sourceIndex:3,sampleIndices:[0],worker:'https://invalid'}
  ]) await assert.rejects(planCafesQh9GpuOrbital(invalid),error=>['VALIDATION_FAILED','RESOURCE_LIMIT'].includes(error?.code) || /Sparse arrays/.test(error?.message));
});

test('serialized agent rejects methods and code locations outside the fixed selection API', async () => {
  for(const command of [
    {protocolVersion:1,requestId:'x',method:'cafes.qh9.rhf-mo.execute',arguments:[]},
    {protocolVersion:1,requestId:'x',method:'cafes.qh9.rhf-mo.project',arguments:[{sampleId:source.sampleId,sourceIndex:3,sampleIndices:[0]}],worker:'url'},
    {protocolVersion:1,requestId:'x',method:'cafes.qh9.rhf-mo.project',arguments:[{sampleId:source.sampleId,sourceIndex:3,sampleIndices:[0]}],kernel:'code'}
  ]) {
    const reply=JSON.parse(await dispatchCafesQh9GpuOrbitalAgent(JSON.stringify(command)));
    assert.equal(reply.ok,false);
    assert.equal(reply.error.code,'VALIDATION_FAILED');
  }
});

test('DataViewer solver registration is opt-in and does not change the ordinary directory', () => {
  const id='cafes-qh9-rhf-mo-gpujs';
  assert.equal(getSolver(id),null);
  assert.equal(publicSolverList().some(entry=>entry.id===id),false);
  const entry=getSolver(id,{enableCafesGpuOrbital:true});
  assert.equal(entry?.id,id);
  assert.equal(typeof entry?.run,'function');
  assert.equal(entry.inputExample.sampleId,source.sampleId);
  assert.equal(publicSolverList({enableCafesGpuOrbital:true}).some(row=>row.id===id),true);
});

test('worker uses only the existing fixed same-origin GPU.js runtime and records hardware limits', () => {
  const worker=readFileSync(new URL('../dataviewer/solvers/adapters/gpujs-qh9-orbital-worker.js',import.meta.url),'utf8');
  assert.match(worker,/gpujs-runtime\/gpu-browser\.min\.js/);
  assert.match(worker,/dispatchWorkgroups/);
  assert.match(worker,/GPUQueue\.prototype, 'submit'/);
  assert.match(worker,/GPUBuffer\.prototype, 'mapAsync'/);
  assert.match(worker,/deviceIdentitySHA256/);
  assert.match(worker,/adapterClass/);
  assert.match(worker,/hardwareGainEligible: false/);
  assert.doesNotMatch(worker,/fetch\s*\(|https?:\/\//);
});

test('fallback status alone cannot satisfy worker adapter identity metadata', () => {
  const worker=readFileSync(new URL('../dataviewer/solvers/adapters/gpujs-qh9-orbital-worker.js',import.meta.url),'utf8');
  assert.match(worker,/const identityFields = \[adapter\.vendor, adapter\.architecture, adapter\.device, adapter\.description\]/);
  assert.match(worker,/if \(!identityFields\.some\(value => value\.length > 0\)\) fail\('GPUJS_DEVICE_IDENTITY_UNAVAILABLE'\)/);
  const identityFields=['','','',''];
  const fallbackAdapterStatus='not-exposed';
  const identityMaterial=[...identityFields,fallbackAdapterStatus].join('\n');
  assert.equal(identityFields.some(value=>value.length>0),false);
  assert.equal(identityMaterial.trim(),fallbackAdapterStatus,
    'the fallback label remains in the digest material but cannot count as device identity');
});

test('full-grid GPU projections are not returned from a cached earlier device receipt', () => {
  const library=readFileSync(new URL('../dataviewer/orbitals/library.mjs',import.meta.url),'utf8');
  assert.match(library,/if \(!freshStoredPayload && !projectStoredQh9Mo && cache\.has\(key\)\)/);
  assert.match(library,/return projectStoredQh9Mo \? result : remember\(key,result\)/);
});

test('DataViewer route resolves only a manifest-pinned stored RHF MO and requires explicit URL opt-in', () => {
  const adapter=readFileSync(new URL('../dataviewer/solvers/adapters/cafes-qh9-orbital-gpujs-adapter.mjs',import.meta.url),'utf8');
  const app=readFileSync(new URL('../dataviewer/solvers/app.mjs',import.meta.url),'utf8');
  assert.match(adapter,/field\.evaluator\?\.type==='stored-qh9-rhf-mo'/);
  assert.match(adapter,/field\.evaluator\.sourceSampleId===selection\.sampleId/);
  assert.match(adapter,/field\.evaluator\.sourceIndex===selection\.sourceIndex/);
  assert.match(adapter,/loadOrbitalField\(dataset,field/);
  assert.match(app,/optIn'\) === 'cafes-qh9-gpujs'/);
  assert.match(app,/enableCafesGpuOrbital: selectedCafesGpuOrbital\(id\)/);
});

test('DataViewer and shared field services reject sparse sample index lists before reading data', async () => {
  await assert.rejects(runCafesQh9OrbitalGpuJs({sampleId:source.sampleId,sourceIndex:3,indices:new Array(1)}),{code:'GPUJS_INPUT'});
  const inspect=createCafesDerivedField({readPinned:async()=>{throw Error('must not read before selection validation');},hashBytes:async()=>''});
  await assert.rejects(inspect({sampleId:source.sampleId,field:'rhf-mo',indices:new Array(1)}),{code:'VALIDATION_FAILED'});
  const module=readFileSync(new URL('../packages/data/src/cafes-derived-field.mjs',import.meta.url),'utf8');
  assert.match(module,/const denseIndices = value => Array\.isArray\(value\)/);
  assert.match(module,/!denseIndices\(selection\.indices\)/);
});

test('paired benchmark selections are dense, unique, and capped at two retained records', () => {
  const first={sampleId:'qm9_000001:frame-000217',sourceIndex:1,indices:[0,1]};
  const second={sampleId:'qm9_000002:frame-000226',sourceIndex:1,indices:[0,1]};
  assert.equal(normalizeCafesQh9BenchmarkSelection(first).length,1);
  assert.deepEqual(normalizeCafesQh9BenchmarkSelection({samples:[first,second]}).map(row=>row.sampleId),[first.sampleId,second.sampleId]);
  assert.throws(()=>normalizeCafesQh9BenchmarkSelection({samples:[first,first]}),{code:'GPUJS_INPUT'});
  assert.throws(()=>normalizeCafesQh9BenchmarkSelection({samples:[first,second,{
    sampleId:'qm9_000003:frame-000001',sourceIndex:1,indices:[0]
  }]}),{code:'GPUJS_INPUT'});
  const sparse={...first,indices:new Array(1)};
  assert.throws(()=>normalizeCafesQh9BenchmarkSelection(sparse),{code:'GPUJS_INPUT'});
  const sparseWithExtra=new Array(1); sparseWithExtra.extra=0;
  assert.throws(()=>normalizeCafesQh9BenchmarkSelection({...first,indices:sparseWithExtra}),{code:'GPUJS_INPUT'});
  let getterReads=0;
  const getterIndices=[0];
  Object.defineProperty(getterIndices,'0',{enumerable:true,configurable:true,get(){getterReads++;return getterReads===1?0:-5;}});
  assert.throws(()=>normalizeCafesQh9BenchmarkSelection({...first,indices:getterIndices}),{code:'GPUJS_INPUT'});
  assert.equal(getterReads,0);
  const extraSamples=[first]; extraSamples.extra=second;
  assert.throws(()=>normalizeCafesQh9BenchmarkSelection({samples:extraSamples}),{code:'GPUJS_INPUT'});
  const getterSamples=[first];
  Object.defineProperty(getterSamples,'0',{enumerable:true,configurable:true,get(){getterReads++;return first;}});
  assert.throws(()=>normalizeCafesQh9BenchmarkSelection({samples:getterSamples}),{code:'GPUJS_INPUT'});
  assert.equal(getterReads,0);
  const accessorSelection={indices:[0],sourceIndex:1};
  Object.defineProperty(accessorSelection,'sampleId',{enumerable:true,get(){getterReads++;return first.sampleId;}});
  assert.throws(()=>normalizeCafesQh9BenchmarkSelection(accessorSelection),{code:'GPUJS_INPUT'});
  assert.equal(getterReads,0);
  assert.throws(()=>normalizeCafesQh9BenchmarkSelection({...first,extra:true}),{code:'GPUJS_INPUT'});
});

test('full-grid paired comparison reports bounded numerical differences and rejects malformed or out-of-tolerance fields', () => {
  const result=compareCafesQh9BenchmarkFields(new Float32Array([0,1,-2]),new Float32Array([0,1+1e-6,-2]));
  assert.equal(result.voxels,3);
  assert.ok(result.maxAbsoluteError<=1e-6);
  assert.match(result.comparison,/not scientific accuracy/);
  assert.throws(()=>compareCafesQh9BenchmarkFields([1],[1,2]),{code:'GPUJS_RESULT'});
  assert.throws(()=>compareCafesQh9BenchmarkFields([1],[1.01]),{code:'GPUJS_FIELD_PARITY'});
  assert.throws(()=>compareCafesQh9BenchmarkFields([NaN],[NaN]),{code:'GPUJS_RESULT'});
});

test('matching ambiguous adapter metadata never establishes physical device identity', () => {
  const digest='a'.repeat(64);
  const result=summarizeCafesGpuAdapterMetadata([
    {reportedAdapterMetadataSHA256:digest,adapterClass:'unclassified',fallbackAdapterStatus:'not-exposed'},
    {reportedAdapterMetadataSHA256:digest,adapterClass:'unclassified',fallbackAdapterStatus:'not-exposed'}
  ]);
  assert.equal(result.sameReportedAdapterMetadata,true);
  assert.equal(result.adapterClassification,'unclassified');
  assert.equal(result.physicalDeviceIdentityConfirmed,false);
  assert.equal(result.reportedFallbackAdapter,false);
  assert.throws(()=>summarizeCafesGpuAdapterMetadata([{reportedAdapterMetadataSHA256:digest,
    adapterClass:'physical-candidate-unverified',fallbackAdapterStatus:'reported-fallback'}]),{code:'GPUJS_RESULT'});
});

test('nested qualification readback is opt-in and preserves unrelated flat provenance rejection', () => {
  const ordinary={summary:'ordinary',metrics:[],provenance:{engine:'test',count:2}};
  assert.equal(validateSolverResult(ordinary).provenance.engine,'test');
  assert.throws(()=>validateSolverResult({...ordinary,provenance:{engine:'test',nested:{count:2}}}),/unsupported value/);
  const qualified={summary:'qualified',metrics:[],provenance:{cafesGpuPairedQualification:1,
    engine:'CAFES-QM9 retained stored-QH9 field comparison',samples:[{sampleId:'fixture',grid:{dimensions:[2,2,2]}}]}};
  assert.deepEqual(validateSolverResult(qualified,{allowCafesGpuPairedQualification:true}).provenance.samples[0].grid.dimensions,[2,2,2]);
  assert.throws(()=>validateSolverResult({...qualified,provenance:{...qualified.provenance,cafesGpuPairedQualification:2}},
    {allowCafesGpuPairedQualification:true}),/exact CAFES paired qualification receipt/);
  const cyclic={};cyclic.self=cyclic;
  assert.throws(()=>validateSolverResult({...qualified,provenance:{...qualified.provenance,cycle:cyclic}},
    {allowCafesGpuPairedQualification:true}),/cyclic/);
});

test('deployment receipt requires exact same-origin release, inventory, running adapter and worker bytes', async () => {
  const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
  const root='https://example.invalid/crystal-developer/';
  const contents=new Map([
    ['dataviewer/solvers/adapters/cafes-qh9-orbital-gpujs-adapter.mjs','export const adapterFixture = true;'],
    ['dataviewer/solvers/adapters/gpujs-qh9-orbital-worker.js','self.onmessage = () => {};'],
    ['dataviewer/solvers/app.mjs','export const appFixture = true;'],
    ['dataviewer/solvers/index.html','<!doctype html><title>fixture</title>'],
    ['dataviewer/orbitals/library.json','{"datasets":[]}'],
    ['dataviewer/solvers/adapter-contract.mjs','fixture validator'],
    ['dataviewer/solvers/adapters/cafes-qh9-benchmark-evidence.mjs','fixture comparison']
  ]);
  const payloadBeforeSiteMetadata=[...contents].map(([path,text])=>{
    const bytes=new TextEncoder().encode(text);
    return {path,bytes:bytes.byteLength,sha256:digest(bytes)};
  });
  const releaseBytes=new TextEncoder().encode(JSON.stringify({schema:1,releaseId:'synthetic-release',
    source:{commit:'a'.repeat(40)},payloadBeforeSiteMetadata}));
  const inventoryBytes=new TextEncoder().encode(JSON.stringify({schema:1,release:'site-release.json',
    source:{commit:'a'.repeat(40)},files:[{path:'site-release.json',bytes:releaseBytes.byteLength,sha256:digest(releaseBytes)},...payloadBeforeSiteMetadata]}));
  const requests=new Map([[root+'site-release.json',releaseBytes],[root+'site-inventory.json',inventoryBytes],
    ...[...contents].map(([path,text])=>[root+path,new TextEncoder().encode(text)])]);
  const fetchImpl=async url=>new Response(requests.get(String(url))??new Uint8Array(),{status:requests.has(String(url))?200:404});
  const evidence=await loadCafesQh9DeploymentEvidence({fetchImpl,baseUrl:root,
    locationRef:{origin:'https://example.invalid',href:root+'dataviewer/solvers/?fixture'},
    moduleUrl:root+'dataviewer/solvers/adapters/cafes-qh9-orbital-gpujs-adapter.mjs',
    workerUrl:root+'dataviewer/solvers/adapters/gpujs-qh9-orbital-worker.js'});
  assert.equal(evidence.sourceCommit,'a'.repeat(40));
  assert.equal(evidence.artifacts.length,7);
  assert.equal(evidence.inventoryBindsRelease,true);
  const badFetch=async url=>String(url).endsWith('gpujs-qh9-orbital-worker.js')
    ? new Response(new TextEncoder().encode('wrong worker bytes'),{status:200}) : fetchImpl(url);
  await assert.rejects(loadCafesQh9DeploymentEvidence({fetchImpl:badFetch,baseUrl:root,
    locationRef:{origin:'https://example.invalid',href:root+'dataviewer/solvers/?fixture'},
    moduleUrl:root+'dataviewer/solvers/adapters/cafes-qh9-orbital-gpujs-adapter.mjs',
    workerUrl:root+'dataviewer/solvers/adapters/gpujs-qh9-orbital-worker.js'}),{code:'DEPLOYMENT_ASSET_MISMATCH'});
});

test('physical route provides explicit two-sample control, pinned deployment evidence, and non-overlapping cancellation lifecycle', () => {
  const html=readFileSync(new URL('../dataviewer/solvers/index.html',import.meta.url),'utf8');
  const app=readFileSync(new URL('../dataviewer/solvers/app.mjs',import.meta.url),'utf8');
  const evidence=readFileSync(new URL('../dataviewer/solvers/adapters/cafes-qh9-benchmark-evidence.mjs',import.meta.url),'utf8');
  const adapter=readFileSync(new URL('../dataviewer/solvers/adapters/cafes-qh9-orbital-gpujs-adapter.mjs',import.meta.url),'utf8');
  const library=readFileSync(new URL('../dataviewer/orbitals/library.mjs',import.meta.url),'utf8');
  assert.match(html,/id="cafes-gpu-two-sample"/);
  assert.match(app,/RUN_ALREADY_ACTIVE/);
  assert.match(app,/qm9_000002:frame-000226/);
  assert.match(app,/activeController\?\.abort\(\)/);
  assert.match(evidence,/payloadBeforeSiteMetadata/);
  assert.match(evidence,/gpujs-qh9-orbital-worker\.js/);
  assert.match(adapter,/freshStoredPayload:true/);
  assert.match(adapter,/sameGrid\(cpu\.grid,gpu\.grid\)/);
  assert.match(adapter,/sameReportedAdapterMetadataAcrossSamples/);
  assert.match(library,/freshStoredPayload = false/);
  assert.match(library,/if \(!freshStoredPayload && !projectStoredQh9Mo && cache\.has\(key\)\)/);
});

test('Pages profile statically pins its exact route, two retained sample selections, notices, budgets and worker runtime', () => {
  const result=verifyCafesQh9GpuPagesProfile();
  assert.equal(result.selectedSamples,2);
  assert.equal(result.runtimeInputs,5);
  assert.equal(result.maxVoxels,35000);
  assert.equal(result.maxBatchRows,2048);
  assert.equal(result.solverExecuted,false);
  assert.equal(result.workerExecuted,false);
  assert.equal(result.archiveDecoded,false);
});
