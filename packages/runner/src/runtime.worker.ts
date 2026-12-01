/// <reference lib="webworker" />
import { newQuickJSWASMModuleFromVariant, newVariant } from 'quickjs-emscripten-core';
import releaseSync from '@jitl/quickjs-wasmfile-release-sync';
import wasmURL from '@jitl/quickjs-wasmfile-release-sync/wasm?url';
import registry from '../../contracts/registry.json';
import { defaultRuntimeBudget, runGuest } from './runtime-core.ts';
import type { RuntimeRequest, RuntimeResult, RuntimeWorkerRequest, RuntimeWorkerResponse } from './types.ts';

declare const self: DedicatedWorkerGlobalScope;
let activeRunId: string | undefined;
let cancelled = false;
const sdkMethods = registry.methods.filter(method => method.surface === 'sdk').map(method => method.name);
function post(result: RuntimeResult): void {
  const response: RuntimeWorkerResponse = { protocolVersion: 1, type: 'result', runId: result.runId, result };
  self.postMessage(response);
}
self.onmessage = event => {
  const message = event.data as RuntimeWorkerRequest;
  if (message?.protocolVersion !== 1) return;
  if (message.type === 'cancel') {
    if (message.runId === activeRunId) cancelled = true;
    return;
  }
  if (message.type !== 'execute' || activeRunId !== undefined) return;
  activeRunId = message.request?.runId;
  cancelled = false;
  void execute(message.request);
};
async function execute(request: RuntimeRequest): Promise<void> {
  const started = performance.now();
  try {
    const variant = newVariant(releaseSync, { wasmLocation: new URL(wasmURL, self.location.href).href });
    const module = await newQuickJSWASMModuleFromVariant(variant);
    const result = await runGuest(module, request, {
      now: () => performance.now(),
      yieldControl: () => new Promise<void>(resolve => setTimeout(resolve, 0)),
      isCancelled: () => cancelled,
      sdkMethods
    });
    post(result);
  } catch (error) {
    post({ protocolVersion: 1, runId: request?.runId ?? 'invalid', state: cancelled ? 'cancelled' : 'failed',
      error: { code: cancelled ? 'CANCELLED' : 'DEPENDENCY_UNAVAILABLE', category: 'runtime', phase: 'initializing',
        message: error instanceof Error ? error.message.slice(0, 4096) : 'QuickJS initialization failed.' },
      stats: { elapsedMs: performance.now() - started, jobsExecuted: 0, turns: 0, vmCreated: false, disposed: false,
        limits: { ...defaultRuntimeBudget, ...request?.budget }, seed: request?.seed ?? 0, randomAlgorithm: 'mulberry32-v1',
        sourceHash: request?.source?.hash ?? '', sourceRevision: request?.source?.revision ?? 0 }
    });
  }
  self.close(); // A Worker belongs to exactly one study.
}
