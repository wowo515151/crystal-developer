import type { QuickJSDeferredPromise, QuickJSHandle, QuickJSWASMModule } from 'quickjs-emscripten-core';
import type { BridgeResponse } from '../../contracts/generated/dtos.js';
import { inspectJson, JsonWireError } from '../../contracts/src/json.ts';
import { BridgeFault, BridgeSession, defaultBridgeLimits, guestSdkFactorySource, protocolError } from './bridge.ts';
import type { RuntimeBudget, RuntimeFailure, RuntimeHost, RuntimeRequest, RuntimeResult, RuntimeStats } from './types.ts';

export const defaultRuntimeBudget: Readonly<RuntimeBudget> = Object.freeze({
  timeoutMs: 30_000, memoryBytes: 64 * 1024 * 1024, stackBytes: 256 * 1024,
  maxJobs: 100_000, jobsPerTurn: 16, turnMillis: 4
});
const sourceBytesLimit = 262144;
const inputsBytesLimit = 2097152;
const utf8 = new TextEncoder();
class RuntimeFault extends Error {
  readonly failure: RuntimeFailure;
  constructor(failure: RuntimeFailure) { super(failure.message); this.failure = failure; }
}
function fault(code: RuntimeFailure['code'], message: string, phase = 'validation'): never {
  throw new RuntimeFault({ code, message, phase, category: code === 'RESOURCE_LIMIT' || code === 'TIMED_OUT' ? 'resource' : 'runtime' });
}
function validString(value: string): boolean {
  for (let i = 0; i < value.length; i++) {
    const first = value.charCodeAt(i);
    if (first >= 0xd800 && first <= 0xdbff) { const second = value.charCodeAt(++i); if (!(second >= 0xdc00 && second <= 0xdfff)) return false; }
    else if (first >= 0xdc00 && first <= 0xdfff) return false;
  }
  return true;
}
export function validateRuntimeRequest(request: RuntimeRequest): { budget: RuntimeBudget; inputJSON: string } {
  try { inspectJson(request, { maxBytes: inputsBytesLimit + sourceBytesLimit + 16384, maxDepth: 40 }); }
  catch (error) { if (error instanceof JsonWireError) fault(error.code, error.message); throw error; }
  if (!request || request.protocolVersion !== 1 || typeof request.runId !== 'string' || !/^[A-Za-z0-9:._-]{1,128}$/.test(request.runId)) fault('INVALID_REQUEST', 'Invalid runtime identity.');
  if (typeof request.javascript !== 'string' || !validString(request.javascript)) fault('INVALID_REQUEST', 'JavaScript must be valid Unicode text.');
  if (request.javascript.length > sourceBytesLimit || utf8.encode(request.javascript).length > sourceBytesLimit) fault('RESOURCE_LIMIT', 'JavaScript source exceeds 256 KiB.');
  if (!request.source || !/^[a-f0-9]{64}$/.test(request.source.hash) || !Number.isSafeInteger(request.source.revision) || request.source.revision < 0) fault('INVALID_REQUEST', 'Invalid immutable source identity.');
  if (!Number.isSafeInteger(request.seed) || request.seed < 0 || request.seed > 0xffffffff) fault('INVALID_REQUEST', 'Seed must be an unsigned 32-bit integer.');
  if(request.budget!==undefined&&(!request.budget||typeof request.budget!=='object'||Array.isArray(request.budget)))fault('INVALID_REQUEST','Runtime budget must be an object.');
  const budget = { ...defaultRuntimeBudget, ...request.budget };
  const ranges: Record<keyof RuntimeBudget, readonly [number, number]> = {
    timeoutMs: [1, 300_000], memoryBytes: [1024 * 1024, 128 * 1024 * 1024], stackBytes: [16384, 1024 * 1024],
    maxJobs: [1, 1_000_000], jobsPerTurn: [1, 128], turnMillis: [1, 20]
  };
  for (const key of Object.keys(budget) as (keyof RuntimeBudget)[]) {
    const range = ranges[key];
    if (!range || !Number.isSafeInteger(budget[key]) || budget[key] < range[0] || budget[key] > range[1]) fault('INVALID_REQUEST', 'Invalid runtime budget: ' + key);
  }
  if(request.bridgeLimits!==undefined&&(!request.bridgeLimits||typeof request.bridgeLimits!=='object'||Array.isArray(request.bridgeLimits)))fault('INVALID_REQUEST','Bridge budget must be an object.');
  if(request.bridgeLimits)for(const [key,value] of Object.entries(request.bridgeLimits)){
    if(!Object.hasOwn(defaultBridgeLimits,key)||!Number.isSafeInteger(value)||value<1||value>defaultBridgeLimits[key as keyof typeof defaultBridgeLimits])fault('INVALID_REQUEST','Invalid bridge budget: '+key);
  }
  try { inspectJson(request.inputs, { maxBytes: inputsBytesLimit, maxDepth: 32 }); }
  catch (error) { if (error instanceof JsonWireError) fault(error.code, error.message); throw error; }
  const inputJSON = JSON.stringify(request.inputs);
  if (utf8.encode(inputJSON).length > inputsBytesLimit) fault('RESOURCE_LIMIT', 'Input bootstrap exceeds 2 MiB.');
  return { budget, inputJSON };
}
function seededRandom(seed: number): () => number {
  let value = seed >>> 0;
  return () => {
    value = (value + 0x6d2b79f5) >>> 0;
    let mixed = Math.imul(value ^ (value >>> 15), 1 | value);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), 61 | mixed);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
}

/** No host evaluation of study code. QuickJS module/context APIs are injected. */
export async function runGuest(module: QuickJSWASMModule, request: RuntimeRequest, host: RuntimeHost): Promise<RuntimeResult> {
  const started = host.now();
  let budget = { ...defaultRuntimeBudget };
  let phase = 'validation';
  let interruption: 'cancelled' | 'deadline' | 'bridge_quota' | undefined;
  let bridge: BridgeSession | undefined;
  let driverLive = true;
  const deferreds = new Map<string,QuickJSDeferredPromise>();
  const allDeferreds = new Set<QuickJSDeferredPromise>();
  const completions: {requestId:string;response:BridgeResponse}[] = [];
  let runtime: ReturnType<QuickJSWASMModule['newRuntime']> | undefined;
  let context: ReturnType<ReturnType<QuickJSWASMModule['newRuntime']>['newContext']> | undefined;
  const owned = new Set<QuickJSHandle>();
  const stats: RuntimeStats = { elapsedMs: 0, jobsExecuted: 0, turns: 0, vmCreated: false, disposed: false,
    limits: budget, seed: request?.seed ?? 0, randomAlgorithm: 'mulberry32-v1',
    sourceHash: request?.source?.hash ?? '', sourceRevision: request?.source?.revision ?? 0 };
  const result: RuntimeResult = { protocolVersion: 1, runId: request?.runId ?? 'invalid', state: 'failed', stats };
  const own = (handle: QuickJSHandle): QuickJSHandle => { owned.add(handle); return handle; };
  const release = (handle: QuickJSHandle): void => { if (owned.delete(handle) && handle.alive) handle.dispose(); };
  let deadline = started + budget.timeoutMs;
  const shouldInterrupt = (): boolean => {
    if (host.isCancelled?.()) interruption ??= 'cancelled';
    if (host.now() >= deadline) interruption ??= 'deadline';
    if (bridge?.callQuotaExceeded) interruption ??= 'bridge_quota';
    return interruption !== undefined;
  };
  const check = (): void => {
    if (!shouldInterrupt()) return;
    fault(interruption === 'cancelled' ? 'CANCELLED' : interruption === 'bridge_quota' ? 'RESOURCE_LIMIT' : 'TIMED_OUT', interruption === 'cancelled' ? 'Study cancelled.' : interruption === 'bridge_quota' ? 'Capability call quota exceeded.' : 'Study deadline exceeded.', phase);
  };
  const guestFailure = (handle: QuickJSHandle): RuntimeFailure => {
    const fallback: RuntimeFailure = { code: 'RUNTIME_ERROR', category: 'runtime', message: 'Guest execution failed.', phase };
    if (!context) return fallback;
    if (interruption) return { code: interruption === 'cancelled' ? 'CANCELLED' : interruption === 'bridge_quota' ? 'RESOURCE_LIMIT' : 'TIMED_OUT', category: interruption === 'cancelled' ? 'runtime' : 'resource', message: interruption === 'cancelled' ? 'Study cancelled.' : interruption === 'bridge_quota' ? 'Capability call quota exceeded.' : 'Study deadline exceeded.', phase };
    const text = (handle: QuickJSHandle, max: number): string | undefined => {
      if (context!.typeof(handle) !== 'string') return undefined;
      const length = context!.getProp(handle, 'length');
      try { if (context!.getNumber(length) > max) return '[Guest text exceeded diagnostic limit]'; }
      finally { length.dispose(); }
      return context!.getString(handle);
    };
    try {
      const kind = context.typeof(handle);
      if (kind === 'string') fallback.message = text(handle, 4096) ?? fallback.message;
      else if (kind === 'object' || kind === 'function') {
        for (const [key, limit] of [['name', 256], ['message', 4096], ['stack', 65536], ['code', 256]] as const) {
          const property = context.getProp(handle, key);
          try {
            const value = text(property, limit);
            if (value) {
              if (key === 'name') fallback.name = value;
              else if (key === 'message') fallback.message = value;
              else if (key === 'stack') fallback.rawStack = value;
              else fallback.guestCode = value;
            }
          } finally { property.dispose(); }
        }
      } else fallback.message = 'Guest threw a ' + kind + ' value.';
    } catch { /* Keep bounded host fallback if an error accessor or allocation fails. */ }
    if (interruption) return { ...fallback, code: interruption === 'cancelled' ? 'CANCELLED' : interruption === 'bridge_quota' ? 'RESOURCE_LIMIT' : 'TIMED_OUT', category: interruption === 'cancelled' ? 'runtime' : 'resource' };
    if (fallback.name === 'InternalError' && /out of memory|stack overflow/i.test(fallback.message)) {
      fallback.resourceHint = /out of memory/i.test(fallback.message) ? 'engine-memory' : 'engine-stack';
      fallback.classificationBasis = 'guest-reported-engine-signature';
    }
    return fallback;
  };
  const accept = (value: { value?: QuickJSHandle; error?: QuickJSHandle }): QuickJSHandle => {
    if (value.error) {
      try { throw new RuntimeFault(guestFailure(value.error)); }
      finally { value.error.dispose(); }
    }
    if (!value.value) fault('INTERNAL_ERROR', 'VM returned no result.', phase);
    return own(value.value);
  };
  const flushCompletions = ():void => {
    if(!driverLive||!context)return;
    while(completions.length){
      check();const next=completions.shift()!,deferred=deferreds.get(next.requestId);
      if(!deferred)continue;
      deferreds.delete(next.requestId);
      const text=context.newString(JSON.stringify(next.response));
      try{deferred.resolve(text);}finally{text.dispose();deferred.dispose();allDeferreds.delete(deferred);}
    }
  };
  const settle = async (handle: QuickJSHandle, requirePromise = false): Promise<QuickJSHandle> => {
    if (!context || !runtime) fault('INTERNAL_ERROR', 'VM unavailable.', phase);
    let first = true;
    while (true) {
      check();
      flushCompletions();
      const state = context.getPromiseState(handle);
      if (first && requirePromise && state.type === 'fulfilled' && state.notAPromise) fault('RUNTIME_ERROR', 'main must return a guest Promise.', phase);
      first = false;
      if(requirePromise&&state.type!=='pending'&&(bridge?.pendingCount??0)>0){
        if(state.type==='fulfilled'&&!state.notAPromise)state.value.dispose();
        if(state.type==='rejected')state.error.dispose();
        result.partialOutputs=true;fault('UNAWAITED_OPERATION','main settled with outstanding capability requests.',phase);
      }
      if (state.type === 'fulfilled') return own(state.notAPromise ? state.value.dup() : state.value);
      if (state.type === 'rejected') {
        try { throw new RuntimeFault(guestFailure(state.error)); }
        finally { state.error.dispose(); }
      }
      const sliceStart = host.now();
      let executed = 0;
      while (runtime.hasPendingJob() && executed < budget.jobsPerTurn && host.now() - sliceStart < budget.turnMillis) {
        check();
        if (stats.jobsExecuted >= budget.maxJobs) fault('RESOURCE_LIMIT', 'Guest job budget exceeded.', phase);
        const job = runtime.executePendingJobs(1);
        if (job.error) {
          try { throw new RuntimeFault(guestFailure(job.error)); }
          finally { job.error.dispose(); }
        }
        stats.jobsExecuted += job.value;
        executed += job.value;
        if (job.value === 0) break;
      }
      stats.turns++;
      host.onTurn?.(stats);
      await host.yieldControl(); // macro-task yield lets Worker IPC and its watchdog advance
    }
  };
  try {
    const validated = validateRuntimeRequest(request);
    budget = validated.budget; stats.limits = budget; deadline = started + budget.timeoutMs;
    check();
    phase = 'initializing';
    host.onPhase?.('initializing');
    runtime = module.newRuntime(); runtime.setMemoryLimit(budget.memoryBytes); runtime.setMaxStackSize(budget.stackBytes);
    runtime.setInterruptHandler(shouldInterrupt);
    runtime.removeModuleLoader(); // no runtime module source, URL resolution or host fetch exists
    context = runtime.newContext(); stats.vmCreated = true;
    if(host.bridge){
      if(host.bridge.limits)for(const [key,value] of Object.entries(host.bridge.limits)){
        if(!Object.hasOwn(defaultBridgeLimits,key)||!Number.isSafeInteger(value)||value<1||value>defaultBridgeLimits[key as keyof typeof defaultBridgeLimits])fault('INVALID_REQUEST','Invalid trusted bridge budget: '+key);
      }
      const limits={...defaultBridgeLimits,...host.bridge.limits};
      for(const key of Object.keys(defaultBridgeLimits) as (keyof typeof defaultBridgeLimits)[])limits[key]=Math.min(limits[key],request.bridgeLimits?.[key]??defaultBridgeLimits[key]);
      bridge=new BridgeSession(request.runId,{...host.bridge,limits});host.bridge.onSession?.(bridge);
    }
    const methods = [...new Set(bridge?.methodNames??host.sdkMethods??[])].filter(name => name !== 'random');
    if (methods.length > 128 || methods.some(name => !/^[a-zA-Z][a-zA-Z0-9]*(?:\.[a-zA-Z][a-zA-Z0-9]*){0,3}$/.test(name) || name.split('.').some(part => ['constructor', 'prototype', '__proto__'].includes(part)))) fault('INTERNAL_ERROR', 'Invalid trusted SDK registry paths.', phase);
    const random = seededRandom(request.seed);
    const randomHandle = own(context.newFunction('random', () => context!.newNumber(random())));
    const inputs = own(context.newString(validated.inputJSON));
    const methodNames = own(context.newString(JSON.stringify(methods)));
    const invoke=bridge?own(context.newFunction('invokeCapability',(indexHandle,payloadHandle,invalidHandle)=>{
      const deferred=context!.newPromise();
      allDeferreds.add(deferred);
      let attempt:ReturnType<BridgeSession['start']>;
      try{
        const index=context!.getNumber(indexHandle);
        if(context!.typeof(indexHandle)!=='number'||!Number.isSafeInteger(index)||index<0||index>=methods.length)throw new BridgeFault('UNSUPPORTED','Unknown fixed capability.');
        if(context!.typeof(payloadHandle)!=='string')throw new BridgeFault('SERIALIZATION_INVALID','Capability payload must be bounded JSON text.');
        const length=context!.getProp(payloadHandle,'length');
        try{if(context!.getNumber(length)>1048576)throw new BridgeFault('RESOURCE_LIMIT','Capability payload text exceeds quota.');}finally{length.dispose();}
        const payload=JSON.parse(context!.getString(payloadHandle));
        const invalid=context!.typeof(invalidHandle)==='boolean'&&context!.getNumber(invalidHandle)===1;
        if(invalid)attempt=bridge!.rejectAttempt(methods[index],new BridgeFault(payload.code==='RESOURCE_LIMIT'?'RESOURCE_LIMIT':'SERIALIZATION_INVALID','Guest arguments are not bounded JSON data.'));
        else attempt=bridge!.start(methods[index],payload);
      }catch(error){attempt=bridge!.rejectAttempt('invalid',error);}
      const returned=own(deferred.handle.dup());
      if(attempt.immediate){
        const text=context!.newString(JSON.stringify(attempt.immediate));
        try{deferred.resolve(text);}finally{text.dispose();deferred.dispose();allDeferreds.delete(deferred);}
      }else{
        deferreds.set(attempt.requestId,deferred);
        void attempt.promise.then(response=>{
          if(!driverLive||!bridge?.live||!deferreds.has(attempt.requestId))return;
          completions.push({requestId:attempt.requestId,response});
        });
      }
      owned.delete(returned);return returned;
    })):undefined;
    const factory = accept(context.evalCode(guestSdkFactorySource, 'runtime-bootstrap.js', { type: 'global' }));
    const sdk = accept(context.callFunction(factory, context.undefined, randomHandle, inputs, methodNames, invoke??context.undefined));
    release(factory); release(randomHandle); release(inputs); release(methodNames);if(invoke)release(invoke);
    check();
    const moduleHandle = accept(context.evalCode(request.javascript, 'research.js', { type: 'module' }));
    const namespace = await settle(moduleHandle);
    release(moduleHandle);
    const main = own(context.getProp(namespace, 'default'));
    if (context.typeof(main) !== 'function') fault('RUNTIME_ERROR', 'Default main export is not callable.', phase);
    phase = 'running'; host.onPhase?.('running'); check();
    const mainPromise = accept(context.callFunction(main, context.undefined, sdk));
    release(main); release(namespace); release(sdk);
    const returned = await settle(mainPromise, true);
    if (context.typeof(returned) !== 'undefined') fault('RUNTIME_ERROR', 'main must resolve without a return value.', phase);
    release(returned); release(mainPromise);
    phase='finalizing';
    host.onPhase?.('finalizing');
    while(runtime.hasPendingJob()||completions.length){
      check();flushCompletions();
      if((bridge?.pendingCount??0)>0){result.partialOutputs=true;fault('UNAWAITED_OPERATION','Finalization found outstanding capabilities.',phase);}
      let executed=0;const start=host.now();
      while(runtime.hasPendingJob()&&executed<budget.jobsPerTurn&&host.now()-start<budget.turnMillis){
        check();if(stats.jobsExecuted>=budget.maxJobs)fault('RESOURCE_LIMIT','Guest job budget exceeded.',phase);
        const job=runtime.executePendingJobs(1);
        if(job.error){try{throw new RuntimeFault(guestFailure(job.error));}finally{job.error.dispose();}}
        stats.jobsExecuted+=job.value;executed+=job.value;
        if((bridge?.pendingCount??0)>0){result.partialOutputs=true;fault('UNAWAITED_OPERATION','A background job started an outstanding capability.',phase);}
        if(job.value===0)break;
      }
      stats.turns++;host.onTurn?.(stats);await host.yieldControl();
    }
    check(); result.state = 'succeeded';
  } catch (error) {
    const failure = error instanceof RuntimeFault ? error.failure : {
      code: 'INTERNAL_ERROR' as const, category: 'runtime' as const, phase,
      message: error instanceof Error ? error.message.slice(0, 4096) : 'Runtime host failure.'
    };
    result.error = failure;
    result.state = failure.code === 'CANCELLED' ? 'cancelled' : failure.code === 'TIMED_OUT' ? 'timed_out' : 'failed';
  } finally {
    phase = 'disposing';
    driverLive=false;
    bridge?.close(protocolError(new BridgeFault(result.error?.code??'CANCELLED',result.error?.message??'Run finalized.')));
    for(const deferred of allDeferreds){
      try{
        if(context?.alive){const text=context.newString(JSON.stringify({ok:false,error:protocolError(new BridgeFault('CANCELLED','Run finalized.'))}));try{deferred.resolve(text);}finally{text.dispose();}}
      }catch{/* Cleanup does not run user callbacks after interruption. */}
      finally{deferred.dispose();}
    }
    allDeferreds.clear();deferreds.clear();completions.length=0;
    if(bridge){result.bridge=bridge.safeSnapshot();if(result.state!=='succeeded'&&result.bridge.issued>0)result.partialOutputs=true;}
    try {
      for (const handle of [...owned].reverse()) release(handle);
      context?.dispose(); runtime?.dispose(); stats.disposed = stats.vmCreated;
    } catch (error) {
      stats.cleanupError = error instanceof Error ? error.message.slice(0, 1024) : 'VM cleanup failed.';
      if (result.state === 'succeeded') { result.state = 'failed'; result.error = { code: 'INTERNAL_ERROR', category: 'runtime', phase, message: 'VM cleanup failed.' }; }
    }
    stats.elapsedMs = Math.max(0, host.now() - started);
  }
  return result;
}
