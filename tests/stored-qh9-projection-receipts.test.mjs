// Plain synthetic metadata only. No grid evaluation, browser, worker, runtime or adapter.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStoredQh9ProjectionLedger as ledger } from '../dataviewer/orbitals/stored-qh9.mjs';

function webgpu() {
  return {
    backend:'webgpu', deviceIdentitySHA256:'a'.repeat(64), adapterClass:'physical-candidate-unverified',
    fallbackAdapterStatus:'reported-not-fallback', hardwareGainEligible:false,
    inputSHA256:'b'.repeat(64), dispatches:1, submissions:1, readbacks:1,
    elapsedMs:2, maxReferenceError:1e-8, cleanup:'completed',
    limits:{ maxBufferSize:2098176, maxStorageBufferBindingSize:2098176, maxComputeWorkgroupSizeX:256,
      maxComputeInvocationsPerWorkgroup:256, maxComputeWorkgroupsPerDimension:65535 }
  };
}

function cpu() {
  return { backend:'cpu-fallback', deviceIdentitySHA256:null, adapterClass:'not-used',
    hardwareGainEligible:false, fallbackReason:'webgpu-api-unavailable', dispatches:0, submissions:0,
    readbacks:0, elapsedMs:1, maxReferenceError:0 };
}

test('projection ledger snapshots a recycled receipt and collects variable times, errors, inputs and counts',()=>{
  const book=ledger();
  const shared=webgpu();
  const first=structuredClone(shared);
  for(let i=0;i<27;i++){
    shared.inputSHA256=(i+1).toString(16).padStart(64,'0');
    shared.elapsedMs=i;
    shared.dispatches=i+1;
    shared.maxReferenceError=i===4?1e-5:0;
    book.append(shared);
  }
  shared.adapterClass='software';
  shared.limits.maxBufferSize=1;
  shared.elapsedMs=800;
  const result=book.finish(401);
  assert.deepEqual(result,{...first,inputSHA256:'1'.padStart(64,'0'),elapsedMs:0,dispatches:378,
    batchInputSHA256:Array.from({length:27},(_,i)=>(i+1).toString(16).padStart(64,'0')),
    submissions:27,readbacks:27,maxReferenceError:1e-5,batches:27,projectionBatchElapsedMs:351,gridElapsedMs:401});
  assert.ok(Object.isFrozen(result.batchInputSHA256));
  assert.throws(()=>result.batchInputSHA256.reverse(),TypeError);
  assert.ok(Object.isFrozen(result) && Object.isFrozen(result.limits));
  assert.throws(()=>book.append(webgpu()));
});

function rejectLater(first,change){
  const book=ledger();
  book.append(first);
  change(first);
  assert.throws(()=>book.append(first),/batch evidence/);
  assert.throws(()=>book.finish(30),/batch evidence/);
  assert.throws(()=>book.append(webgpu()),/batch evidence/);
}

test('receipt snapshots reject field drift on reused buffers even when the device hash stays constant',()=>{
  for(const modify of [
    r=>r.adapterClass='software',
    r=>r.adapterClass='unclassified',
    r=>r.fallbackAdapterStatus='not-exposed',
    r=>Object.assign(r,{adapterClass:'reported-fallback',fallbackAdapterStatus:'reported-fallback'}),
    r=>r.deviceIdentitySHA256='e'.repeat(64),
    r=>r.limits.maxComputeInvocationsPerWorkgroup++,
    r=>r.cleanup='unconfirmed',
    r=>r.hardwareGainEligible=true,
    r=>r.inputSHA256=null,
    r=>r.dispatches=0,
    r=>r.submissions=Number.MAX_SAFE_INTEGER,
    r=>r.readbacks=1.5,
    r=>r.maxReferenceError=-1,
    r=>r.elapsedMs=Infinity,
    r=>r.fallbackReason='gpujs-runtime',
    r=>r.limits.maxBufferSize=NaN,
    r=>r.adapterClass='reported-fallback'
  ]) rejectLater(webgpu(),modify);
  for(const key of Object.keys(webgpu())) rejectLater(webgpu(),r=>delete r[key]);
  for(const key of Object.keys(webgpu().limits)) rejectLater(webgpu(),r=>delete r.limits[key]);
});

test('uniform software, undisclosed fallback status and fallback adapter remain descriptive reports',()=>{
  for(const [adapterClass,fallbackAdapterStatus] of [
    ['software','reported-not-fallback'],['physical-candidate-unverified','not-exposed'],
    ['reported-fallback','reported-fallback'],['unclassified','not-exposed']
  ]){
    const book=ledger();
    for(let i=0;i<2;i++) book.append({...webgpu(),adapterClass,fallbackAdapterStatus});
    const report=book.finish(10);
    assert.equal(report.adapterClass,adapterClass);
    assert.equal(report.fallbackAdapterStatus,fallbackAdapterStatus);
    assert.equal(report.hardwareGainEligible,false);
  }
});

test('CPU fallback preserves its own shape and reason, rejecting mixed or partial evidence',()=>{
  const book=ledger();
  book.append(cpu());
  book.append({...cpu(),elapsedMs:4});
  assert.deepEqual(book.finish(8),{...cpu(),batches:2,projectionBatchElapsedMs:5,gridElapsedMs:8});
  for(const update of [
    r=>r.fallbackReason='gpujs-runtime',
    r=>r.hardwareGainEligible=true,
    r=>r.dispatches=1,
    r=>r.maxReferenceError=.5,
    r=>r.adapterClass='software',
    r=>r.cleanup='completed',
    r=>r.fallbackReason='unknown'
  ]) rejectLater(cpu(),update);
  for(const key of Object.keys(cpu())) rejectLater(cpu(),r=>delete r[key]);
  for(const [first,next] of [[webgpu(),cpu()],[cpu(),webgpu()]]){
    const mixed=ledger();
    mixed.append(first);
    assert.throws(()=>mixed.append(next),/batch evidence/);
    assert.throws(()=>mixed.finish(12),/batch evidence/);
  }
});

test('partial, inherited or active metadata cannot complete a projection receipt',()=>{
  assert.throws(()=>ledger().finish(1),/batch evidence/);
  let getterCalls=0;
  for(const update of [
    r=>Object.defineProperty(r,'cleanup',{get(){ getterCalls++; return 'completed'; }}),
    r=>Object.defineProperty(r.limits,'maxBufferSize',{get(){ getterCalls++; return 2098176; }}),
    r=>Object.setPrototypeOf(r,{cleanup:'completed'}),
    r=>r.inputSHA256='x'.repeat(64),
    r=>r.hardwareGainEligible=null
  ]){
    const rec=webgpu();
    update(rec);
    assert.throws(()=>ledger().append(rec),/batch evidence/);
  }
  assert.equal(getterCalls,0);
  const long=ledger();
  long.append({...webgpu(),elapsedMs:Number.MAX_VALUE});
  assert.throws(()=>long.append({...webgpu(),elapsedMs:Number.MAX_VALUE}),/batch evidence/);
  assert.throws(()=>long.finish(19),/batch evidence/);
});
