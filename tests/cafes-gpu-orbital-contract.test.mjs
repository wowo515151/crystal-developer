import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { validateGpuJsQh9OrbitalBatch, checkGpuJsQh9OrbitalReference } from '../dataviewer/solvers/adapters/gpujs-qh9-orbital-host.mjs';
import { runCafesQh9OrbitalGpuJs } from '../dataviewer/solvers/adapters/cafes-qh9-orbital-gpujs-adapter.mjs';
import { planCafesQh9GpuOrbital, cafesQh9GpuOrbitalOperator } from '../packages/chains/src/cafes-qh9-gpu-orbital-study.ts';
import { dispatchCafesQh9GpuOrbitalAgent } from '../packages/sdk/src/cafes-qh9-gpu-orbital-agent.mjs';
import { getSolver, publicSolverList } from '../dataviewer/solvers/registry.mjs';
import { createCafesDerivedField } from '../packages/data/src/cafes-derived-field.mjs';
import { verifyCafesQh9GpuPagesProfile } from '../scripts/verify-cafes-qh9-gpujs-pages-profile.mjs';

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

test('full-grid GPU projections are not returned from a cached earlier device receipt', () => {
  const library=readFileSync(new URL('../dataviewer/orbitals/library.mjs',import.meta.url),'utf8');
  assert.match(library,/if \(!projectStoredQh9Mo && cache\.has\(key\)\)/);
  assert.match(library,/return projectStoredQh9Mo \? result : remember\(key,result\)/);
});

test('DataViewer route resolves only a manifest-pinned stored RHF MO and requires explicit URL opt-in', () => {
  const adapter=readFileSync(new URL('../dataviewer/solvers/adapters/cafes-qh9-orbital-gpujs-adapter.mjs',import.meta.url),'utf8');
  const app=readFileSync(new URL('../dataviewer/solvers/app.mjs',import.meta.url),'utf8');
  assert.match(adapter,/field\.evaluator\?\.type==='stored-qh9-rhf-mo'/);
  assert.match(adapter,/field\.evaluator\.sourceSampleId===input\.sampleId/);
  assert.match(adapter,/field\.evaluator\.sourceIndex===input\.sourceIndex/);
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
