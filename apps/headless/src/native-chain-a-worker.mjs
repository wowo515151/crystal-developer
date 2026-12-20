// Node-only host entry. The executable capability is fixed here, never in a request.
import { executeNativeChainAGraph } from '../../../packages/runner/src/native-histogram-host.mjs';
import { runDeclaredChainAGraph } from '../../../packages/chains/src/chain-a-graph-service.ts';
import { createR1NativeRun } from './r1-native.ts';

/** Add the fixed native executor to trusted R1 host configuration. */
export function nativeWorkerR1Options(options) {
  return { ...options, chainAGraphExecutor: executeNativeChainAGraph };
}

export function createNativeWorkerR1Run(options) {
  return createR1NativeRun(nativeWorkerR1Options(options));
}

/** Fixed host hook for a serialized agent's runChainAGraph operation. */
export function runNativeWorkerChainAGraph(request, signal) {
  return runDeclaredChainAGraph(request, signal, executeNativeChainAGraph);
}
