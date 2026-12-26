import { startBrowserHistogram, browserHistogramSnapshot } from '../../../dataviewer/solvers/adapters/first-party-pair-distance-histogram-pool.mjs';
import { executeChainAGraph } from '../../chains/src/chain-a-graph.ts';
import { NativeScheduler } from './scheduler.ts';

const scheduler = new NativeScheduler({ concurrency: 2, maxQueued: 64 });
export { browserHistogramSnapshot };

/** The scheduler waits for actual computation settlement after cancellation. */
export async function runBrowserHistogram(input, signal) {
  const task = startBrowserHistogram(input, signal);
  try { return (await task.result).raw; }
  finally { await task.settled; }
}

/** Fixed browser graph host. No executable capability is read from a graph. */
export function executeBrowserChainAGraph(definition, inputs, signal, observeAttempt = false) {
  const pool = browserHistogramSnapshot();
  if (pool.unavailable === pool.capacity) {
    return Promise.reject(Object.assign(new Error('RESOURCE_LIMIT'), { code: 'RESOURCE_LIMIT' }));
  }
  return executeChainAGraph(definition, inputs, signal, scheduler, runBrowserHistogram, observeAttempt === true);
}
