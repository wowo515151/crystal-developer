// Fixed Node-only worker. Verify the provisioned runtime before importing it.
import { parentPort, workerData } from 'node:worker_threads';
import { readFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { createCapturedChainBStudyHost, snapshotCapturedChainBRequest, capturedChainBRuntimeIdentity } from '../../../packages/chains/src/chain-b-study.ts';

const digest = bytes => createHash('sha256').update(bytes).digest('hex');
try {
  const request = snapshotCapturedChainBRequest(workerData);
  const moduleUrl = new URL('../../../assets/solvers/openchemlib.js', import.meta.url);
  const resourceUrl = new URL('../../../assets/solvers/resources.json', import.meta.url);
  const [moduleStat, resourceStat] = await Promise.all([stat(moduleUrl), stat(resourceUrl)]);
  if (moduleStat.size !== 1101184 || resourceStat.size !== 1351963)
    throw Object.assign(Error(), { code: 'DEPENDENCY_UNAVAILABLE' });
  const moduleBytes = await readFile(moduleUrl), resources = await readFile(resourceUrl);
  if (digest(moduleBytes) !== '2d7fb693bc4ee83dbc8d3a2fd3cd7edcc0195ac2af3b5daac948b4f99cede4b3' ||
    digest(resources) !== 'd2741130d5a5546aeebebc43eb3dac937881b04755fefe5925e4b228a56bee14')
    throw Object.assign(Error(), { code: 'DEPENDENCY_UNAVAILABLE' });
  globalThis.fetch = async url => {
    if (String(url) !== resourceUrl.href) throw Error('Resource access denied');
    return new Response(resources);
  };
  const OCL = await import('../../../assets/solvers/openchemlib.js');
  await OCL.Resources.registerFromUrl(resourceUrl.href);
  const { project } = await createCapturedChainBStudyHost(OCL, capturedChainBRuntimeIdentity)(request);
  parentPort.postMessage({ type: 'result', project });
} catch (error) {
  parentPort.postMessage({ type: 'error', code: ['VALIDATION_FAILED','DEPENDENCY_UNAVAILABLE'].includes(error?.code)
    ? error.code : 'OPERATOR_FAILED' });
}
