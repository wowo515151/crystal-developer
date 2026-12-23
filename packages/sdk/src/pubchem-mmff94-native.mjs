// Native-only SDK entry. A retained selection grants no execution authority by itself.
import { Worker } from 'node:worker_threads';
import { inspectPubChemIdentityCapture } from './pubchem-identity.mjs';
import { preparePubChemMMFF94Selection } from './pubchem-solver-selection.mjs';
import { sha256Text } from '../../chains/src/sha256.ts';
import { canonical } from '../../imports/src/json.ts';
import { validateSolverResult } from '../../../dataviewer/solvers/adapter-contract.mjs';

const failure = code => Object.assign(new Error(code), { code });
/** Explicit native execution of one selected SMILES. No provider request or mapped Chain B conversion. */
export async function runPubChemMMFF94Selection(raw, cid, { signal } = {}) {
  const cancelled = () => failure('CANCELLED');
  if (signal?.aborted) throw cancelled();
  const inspected = await inspectPubChemIdentityCapture(raw);
  const selection = await preparePubChemMMFF94Selection(inspected.capture, cid);
  if (signal?.aborted) throw cancelled();
  if (selection.status !== 'input-ready') throw failure('INPUT_INELIGIBLE');
  const binding = { cid, captureSHA256: await sha256Text(canonical(inspected.capture)),
    inputSHA256: await sha256Text(canonical(selection.input)), propertiesSHA256: selection.provenance.propertiesSha256 };
  if (signal?.aborted) throw cancelled();
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL('../../../apps/headless/src/native-pubchem-mmff94-worker.mjs', import.meta.url),
      { workerData: selection.input, execArgv: [] });
    let settled = false;
    const finish = (error, value) => {
      if (settled) return;
      settled = true; clearTimeout(timer); signal?.removeEventListener('abort', abort);
      // The caller's result is fixed here. Wait for the worker's exit acknowledgment.
      let cleanupTimer;
      const cleanupLimit = new Promise((_, fail) => {
        cleanupTimer = setTimeout(() => fail(failure('CLEANUP_UNCONFIRMED')), 3000);
      });
      Promise.race([worker.terminate(), cleanupLimit]).then(() => {
        clearTimeout(cleanupTimer);
        if (error) reject(error); else resolve({ ...value, cleanup: { status: 'worker-exit-acknowledged' } });
      }, () => { clearTimeout(cleanupTimer); reject(failure('CLEANUP_UNCONFIRMED')); });
    };
    const abort = () => finish(cancelled());
    const timer = setTimeout(() => finish(failure('RESOURCE_LIMIT')), 30000);
    signal?.addEventListener('abort', abort, { once: true });
    if (signal?.aborted) { abort(); return; }
    worker.on('message', message => {
      if (message?.type === 'error') {
        finish(failure(['VALIDATION_FAILED','DEPENDENCY_UNAVAILABLE'].includes(message.code) ? message.code : 'OPERATOR_FAILED')); return;
      }
      try {
        if (message?.type !== 'result' || !Array.isArray(message.execArgv) || message.execArgv.length !== 0) throw Error();
        finish(null, { binding, solverId: 'openchemlib-mmff94', runtime: { execArgv: [] },
          result: validateSolverResult(message.result) });
      } catch { finish(failure('VALIDATION_FAILED')); }
    });
    worker.on('error', () => finish(failure('DEPENDENCY_UNAVAILABLE')));
    worker.on('exit', () => { if (!settled) finish(failure('OPERATOR_FAILED')); });
  });
}
