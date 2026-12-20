// Fixed native worker entry. No caller-selected module or executable input.
import { parentPort, workerData } from 'node:worker_threads';
import { calculateFirstPartyPairDistanceHistogram } from '../../../dataviewer/solvers/adapters/first-party-pair-distance-histogram-core.mjs';

parentPort.once('message', message => {
  if (message !== 'start') { parentPort.close(); return; }
  try { parentPort.postMessage({ type: 'result', value: calculateFirstPartyPairDistanceHistogram(workerData) }); }
  catch { parentPort.postMessage({ type: 'failed' }); }
  finally { parentPort.close(); }
});
parentPort.postMessage({ type: 'ready' });
