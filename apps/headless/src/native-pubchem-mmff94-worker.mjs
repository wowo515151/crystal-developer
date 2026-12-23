// Fixed native SMILES worker. The host stages the pinned OCL assets on GitHub.
import { parentPort, workerData } from 'node:worker_threads';
import { readFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { validateOpenChemLibRequest } from '../../../dataviewer/solvers/adapters/openchemlib-input.mjs';
import { runOpenChemLibSingle } from '../../../dataviewer/solvers/adapters/openchemlib-single.mjs';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
try {
  const request = validateOpenChemLibRequest(workerData);
  if (request.conformerCount !== 1) throw Object.assign(Error(), { code: 'VALIDATION_FAILED' });
  const moduleUrl = new URL('../../../assets/solvers/openchemlib.js', import.meta.url);
  const resourceUrl = new URL('../../../assets/solvers/resources.json', import.meta.url);
  let moduleBytes, resources;
  try {
    const [m, r] = await Promise.all([stat(moduleUrl), stat(resourceUrl)]);
    if (m.size !== 1101184 || r.size !== 1351963) throw Error();
    [moduleBytes, resources] = await Promise.all([readFile(moduleUrl), readFile(resourceUrl)]);
    if (digest(moduleBytes) !== '2d7fb693bc4ee83dbc8d3a2fd3cd7edcc0195ac2af3b5daac948b4f99cede4b3' ||
        digest(resources) !== 'd2741130d5a5546aeebebc43eb3dac937881b04755fefe5925e4b228a56bee14') throw Error();
  } catch { throw Object.assign(Error(), { code: 'DEPENDENCY_UNAVAILABLE' }); }
  globalThis.fetch = async url => {
    if (String(url) !== resourceUrl.href) throw Error('Resource access denied');
    return new Response(resources);
  };
  const OCL = await import('../../../assets/solvers/openchemlib.js');
  await OCL.Resources.registerFromUrl(resourceUrl.href);
  parentPort.postMessage({ type: 'result', execArgv: process.execArgv, result: runOpenChemLibSingle(OCL, request) });
} catch (error) {
  parentPort.postMessage({ type: 'error', code: ['VALIDATION_FAILED','DEPENDENCY_UNAVAILABLE'].includes(error?.code)
    ? error.code : 'OPERATOR_FAILED' });
}
