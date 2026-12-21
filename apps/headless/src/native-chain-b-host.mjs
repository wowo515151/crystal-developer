import { Worker } from 'node:worker_threads';
import { NativeScheduler } from '../../../packages/runner/src/scheduler.ts';
import { scheduleNativeStudyWorker } from '../../../packages/runner/src/native-study-worker-broker.mjs';
import { snapshotCapturedChainBRequest, inspectCapturedChainBProject } from '../../../packages/chains/src/chain-b-study.ts';

const scheduler = new NativeScheduler({ concurrency: 2, maxQueued: 8 });
let workersStarted = 0, workersExited = 0;
/** Read-only host lifecycle counters. These do not expose workers or grant execution. */
export function capturedChainBNativeSnapshot() {
  return Object.freeze({ ...scheduler.snapshot(), workersStarted, workersExited, concurrency: 2 });
}
const fault = code => Object.assign(Error(code), { code });
/** Explicit native-only host. The provisioned worker path is fixed, never request data. */
export async function runNativeCapturedChainB(raw, signal) {
  const request = snapshotCapturedChainBRequest(raw);
  if (signal?.aborted) throw fault('CANCELLED');
  const task = scheduler.scheduleTracked(async active => {
    const shared = scheduleNativeStudyWorker(async workerSignal => {
        if (workerSignal.aborted) throw fault('CANCELLED');
        const worker = new Worker(new URL('./native-chain-b-worker.mjs', import.meta.url), { workerData: request, execArgv: [] });
        workersStarted++;
        const exited = new Promise(resolve => worker.once('exit', code => { workersExited++; resolve(code); }));
        let stopping;
        const stop = () => stopping ??= worker.terminate().catch(() => exited);
        const abort = () => { void stop().catch(() => {}); };
        workerSignal.addEventListener('abort', abort, { once: true });
        try {
          const project = await new Promise((resolve, reject) => {
            worker.once('message', message => {
              if (workerSignal.aborted) reject(fault('CANCELLED'));
              else if (message?.type === 'result' && typeof message.project === 'string' &&
                new TextEncoder().encode(message.project).length <= 1046528) resolve(message.project);
              else reject(fault(['VALIDATION_FAILED','DEPENDENCY_UNAVAILABLE'].includes(message?.code) ? message.code : 'OPERATOR_FAILED'));
            });
            worker.once('error', () => reject(fault('DEPENDENCY_UNAVAILABLE')));
            worker.once('exit', () => reject(fault(workerSignal.aborted ? 'CANCELLED' : 'OPERATOR_FAILED')));
            if (workerSignal.aborted) reject(fault('CANCELLED'));
          });
          if (workerSignal.aborted) throw fault('CANCELLED');
          return await inspectCapturedChainBProject(project, workerSignal);
        } finally {
          workerSignal.removeEventListener('abort', abort);
          await stop(); await exited; // Node exit acknowledgement precedes scheduler release.
          worker.removeAllListeners();
        }
    }, { runId: 'captured-chain-b-worker', signal: active });
    try { return await shared.result; } finally { await shared.settled; }
  }, { runId: 'captured-chain-b', signal, timeoutMs: 45000 });
  try {
    const inspected = await task.result;
    return { ...inspected, trust: 'native-produced' };
  } finally { await task.settled; }
}
export { inspectCapturedChainBProject };
