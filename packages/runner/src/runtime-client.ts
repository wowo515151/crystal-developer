import { defaultRuntimeBudget, validateRuntimeRequest } from './runtime-core.ts';
import type { RuntimeExecutionOptions, RuntimeFailure, RuntimeRequest, RuntimeResult, RuntimeWorkerRequest, RuntimeWorkerResponse } from './types.ts';
import { capabilityToken, type CapabilityBroker } from './bridge.ts';

export interface RuntimeClientOptions {
  createWorker?(): Worker;
  hardStopGraceMs?: number;
  brokerFactory?(run:{runId:string;capabilityToken:string}):CapabilityBroker;
}
interface ActiveRun {
  id: string;
  worker: Worker;
  cancelled: boolean;
  stopTimer?: ReturnType<typeof setTimeout>;
  deadlineTimer: ReturnType<typeof setTimeout>;
  finish(result: RuntimeResult): void;
  cancelResult(): RuntimeResult;
  closeBroker(): void;
}
export class RuntimeClient {
  private active?: ActiveRun;
  private readonly createWorker: () => Worker;
  private readonly grace: number;
  private readonly brokerFactory?:RuntimeClientOptions['brokerFactory'];
  constructor(options: RuntimeClientOptions = {}) {
    this.createWorker = options.createWorker ?? (() => new Worker(new URL('./runtime.worker.ts', import.meta.url), { type: 'module' }));
    this.grace = options.hardStopGraceMs ?? 100;
    this.brokerFactory=options.brokerFactory;
    if (!Number.isSafeInteger(this.grace) || this.grace < 10 || this.grace > 1000) throw new Error('Invalid hard-stop grace.');
  }
  execute(input: RuntimeRequest, options: RuntimeExecutionOptions = {}): Promise<RuntimeResult> {
    let request = input;
    const started = performance.now();
    const failure = (error: RuntimeFailure, hardStop = false): RuntimeResult => ({
      protocolVersion: 1, runId: request?.runId ?? 'invalid',
      state: error.code === 'CANCELLED' ? 'cancelled' : error.code === 'TIMED_OUT' ? 'timed_out' : 'failed', error,
      stats: { elapsedMs: performance.now() - started, jobsExecuted: 0, turns: 0, vmCreated: null, disposed: null,
        limits: { ...defaultRuntimeBudget, ...request?.budget }, seed: request?.seed ?? 0, randomAlgorithm: 'mulberry32-v1',
        sourceHash: request?.source?.hash ?? '', sourceRevision: request?.source?.revision ?? 0, hardStop }
    });
    if (this.active) return Promise.resolve(failure({ code: 'INVALID_REQUEST', category: 'runtime', message: 'A study is already active.' }));
    let timeout: number;
    try {
      const validated = validateRuntimeRequest(request);
      timeout = validated.budget.timeoutMs;
      request = { protocolVersion: 1, runId: request.runId, javascript: request.javascript,
        source: { hash: request.source.hash, revision: request.source.revision },
        inputs: JSON.parse(validated.inputJSON), seed: request.seed, budget: { ...validated.budget },
        ...(request.bridgeLimits?{bridgeLimits:{...request.bridgeLimits}}:{}) };
    }
    catch (error) {
      const known = (error as { failure?: RuntimeFailure }).failure;
      return Promise.resolve(failure(known ?? { code: 'INVALID_REQUEST', category: 'runtime', message: 'Invalid study request.' }));
    }
    return new Promise(resolve => {
      let worker: Worker;
      try { worker = this.createWorker(); }
      catch (error) {
        resolve(failure({ code: 'DEPENDENCY_UNAVAILABLE', category: 'runtime', phase: 'initializing', message: error instanceof Error ? error.message : 'Worker creation failed.' }));
        return;
      }
      let settled = false;
      let phaseIndex = -1;
      const token=this.brokerFactory?capabilityToken():undefined;
      let broker:CapabilityBroker|undefined;
      try{if(token)broker=this.brokerFactory!({runId:request.runId,capabilityToken:token});}
      catch{worker.terminate();resolve(failure({code:'INTERNAL_ERROR',category:'runtime',message:'Native broker initialization failed.'}));return;}
      const active: ActiveRun = {
        id: request.runId, worker, cancelled: false,
        closeBroker:()=>broker?.close(),
        cancelResult: () => failure({ code: 'CANCELLED', category: 'runtime', phase: 'watchdog', message: 'Cancellation grace expired; Worker terminated.' }, true),
        deadlineTimer: setTimeout(() => active.finish(failure({ code: active.cancelled ? 'CANCELLED' : 'TIMED_OUT', category: active.cancelled ? 'runtime' : 'resource', phase: 'watchdog', message: active.cancelled ? 'Study cancelled by hard Worker stop.' : 'Host hard deadline terminated the Worker.' }, true)), timeout + this.grace),
        finish: result => {
          if (settled) return;
          settled = true;
          clearTimeout(active.deadlineTimer);
          if (active.stopTimer !== undefined) clearTimeout(active.stopTimer);
          worker.onmessage = null; worker.onerror = null; worker.terminate();
          broker?.close();
          result.stats.workerTerminated = true;
          if (this.active === active) this.active = undefined;
          resolve(result);
        }
      };
      this.active = active;
      worker.onerror = event => active.finish(failure({ code: active.cancelled ? 'CANCELLED' : 'RUNTIME_ERROR', category: 'runtime', phase: 'worker', message: (event.message || 'Runtime Worker failed.').slice(0, 4096) }));
      worker.onmessage = event => {
        const message = event.data as RuntimeWorkerResponse;
        if(message?.protocolVersion===1&&message.runId===active.id&&message.type==='phase'){
          if(settled||active.cancelled||this.active!==active||message.source?.hash!==request.source.hash||message.source?.revision!==request.source.revision)return;
          const index=['initializing','running','finalizing'].indexOf(message.phase);
          if(index<0||index<=phaseIndex)return;
          phaseIndex=index;
          try{options.onPhase?.(message.phase);}catch{active.finish(failure({code:'INTERNAL_ERROR',category:'runtime',message:'Trusted runtime phase observer failed.'}));}
          return;
        }
        if(message?.protocolVersion===1&&message.runId===active.id&&message.type==='bridge-cancel'){broker?.cancel(message.requestId);return;}
        if(message?.protocolVersion===1&&message.runId===active.id&&message.type==='bridge-request'){
          if(!broker||settled||active.cancelled||this.active!==active)return;
          void broker.dispatch(message.request).then(response=>{
            if(settled||active.cancelled||this.active!==active)return;
            const reply:RuntimeWorkerRequest={protocolVersion:1,type:'bridge-response',runId:active.id,response};
            try{worker.postMessage(reply);}catch{/* Closed Worker completions never call VM APIs. */}
          });
          return;
        }
        if (message?.protocolVersion !== 1 || message.type !== 'result' || message.runId !== active.id || message.result?.runId !== active.id || message.result.protocolVersion !== 1) return;
        const result = message.result;
        if (!['succeeded', 'failed', 'cancelled', 'timed_out'].includes(result.state) || !result.stats || !Number.isFinite(result.stats.elapsedMs) || result.stats.sourceHash !== request.source.hash || result.stats.sourceRevision !== request.source.revision) return;
        if (active.cancelled) {
          result.state = 'cancelled'; result.error = { code: 'CANCELLED', category: 'runtime', phase: 'cancelling', message: 'Study cancelled.' };
        }
        active.finish(result);
      };
      const message: RuntimeWorkerRequest = { protocolVersion: 1, type: 'execute', request,...(token?{nativeBridgeToken:token}:{}) };
      try { worker.postMessage(message); }
      catch { active.finish(failure({ code: 'INVALID_REQUEST', category: 'runtime', message: 'Study request could not be cloned into the Worker.' })); }
    });
  }
  cancel(runId?: string): void {
    const active = this.active;
    if (!active || (runId !== undefined && active.id !== runId) || active.cancelled) return;
    active.cancelled = true;
    active.closeBroker();
    const message: RuntimeWorkerRequest = { protocolVersion: 1, type: 'cancel', runId: active.id };
    try { active.worker.postMessage(message); }
    catch { active.finish(active.cancelResult()); return; }
    active.stopTimer = setTimeout(() => active.finish(active.cancelResult()), this.grace);
  }
}
