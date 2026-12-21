import { Worker } from 'node:worker_threads';
import { scheduleNativeStudyWorker } from './native-study-worker-broker.mjs';
import { validateFirstPartyPairDistanceHistogramInput } from '../../../dataviewer/solvers/adapters/first-party-pair-distance-histogram-contract.mjs';
import { validateSolverResult } from '../../../dataviewer/solvers/adapter-contract.mjs';
import { executeChainAGraph } from '../../chains/src/chain-a-graph.ts';

const cancelled = () => Object.assign(Error('Native worker cancelled.'), { code: 'CANCELLED' });
const failed = () => Object.assign(Error('Native worker failed.'), { code: 'OPERATOR_FAILED' });

/** Native host only. The returned promise settles after Worker.terminate acknowledges exit. */
export function createNativeHistogramHost(observe = () => {}) {
  const notify = event => { try { observe(event); } catch { /* Observation cannot change worker ownership. */ } };
  const run = async (snapshot, signal) => {
    if (signal.aborted) throw cancelled();
    const worker = new Worker(new URL('./native-histogram-worker.mjs', import.meta.url), { workerData: snapshot, execArgv: [] });
    notify({ type: 'spawned', name: snapshot.name });
    let stopping;
    const exited = new Promise(resolve => worker.once('exit', resolve));
    const stop = () => stopping ??= worker.terminate().catch(() => exited);
    const onAbort = () => { void stop().catch(() => {}); };
    signal.addEventListener('abort', onAbort, { once: true });
    try {
      const value = await new Promise((resolve, reject) => {
        worker.on('message', message => {
          if (signal.aborted) { reject(cancelled()); return; }
          if (message?.type === 'ready') {
            worker.postMessage('start');
            notify({ type: 'dispatched', name: snapshot.name });
          } else if (message?.type === 'result') {
            // Validate the worker response without changing the core's receipt-bound value.
            try { validateSolverResult(message.value); resolve(message.value); } catch { reject(failed()); }
          } else reject(failed());
        });
        worker.once('error', () => reject(failed()));
        worker.once('exit', () => reject(signal.aborted ? cancelled() : failed()));
        if (signal.aborted) reject(cancelled());
      });
      if (signal.aborted) throw cancelled();
      return value;
    } finally {
      signal.removeEventListener('abort', onAbort);
      // A result or abort alone is insufficient to release the scheduler slot.
      const exitCode = await stop();
      notify({ type: 'exited', name: snapshot.name, exitCode });
      worker.removeAllListeners();
    }
  };
  return async (input, signal) => {
    // Snapshot synchronously before scheduling can yield to another caller.
    const snapshot = validateFirstPartyPairDistanceHistogramInput(input);
    const task = scheduleNativeStudyWorker(active => run(snapshot, active), { runId: 'native-a-histogram', signal });
    try { return await task.result; } finally { await task.settled; }
  };
}

/** Fixed native entry. The browser graph remains independent of Node worker APIs. */
export function executeNativeChainAGraph(definition, inputs, signal, scheduler, observe) {
  return executeChainAGraph(definition, inputs, signal, scheduler, createNativeHistogramHost(observe));
}
