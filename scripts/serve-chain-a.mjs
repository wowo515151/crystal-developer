import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { stat } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { projectPubChemCapture } from '../packages/chains/src/chain-a-study.ts';
import { createStaticModuleHandler, sendLocalText } from './local-static-host.mjs';

// Fixed routes only. The browser receives the same first-party sources used by the native checks.
export const chainAStaticFiles = Object.freeze([
  'apps/web/chain-a/index.html', 'apps/web/chain-a/entry.mjs', 'apps/web/chain-a/style.css',
  'packages/chains/src/chain-a-controller.ts', 'packages/chains/src/chain-a-study.ts',
  'packages/chains/src/chain-a.ts', 'packages/chains/src/chain-executor.ts', 'packages/chains/src/sha256.ts',
  'packages/contracts/src/json.ts', 'packages/imports/src/json.ts', 'packages/runner/src/scheduler.ts',
  'packages/projects/src/owned-project-contracts.ts', 'packages/projects/src/store.ts', 'packages/projects/src/research-package.ts',
  'dataviewer/solvers/adapters/first-party-pair-distance-histogram-core.mjs',
  'dataviewer/solvers/adapters/first-party-pair-distance-histogram-contract.mjs',
  'dataviewer/solvers/adapter-contract.mjs', 'dataviewer/solvers/adapters/molstar-view-contract.mjs'
]);
export async function prepareChainACapture(captureText) {
  if (typeof captureText !== 'string' || new TextEncoder().encode(captureText).length > 262144) throw new RangeError('Invalid capture size');
  const capture = JSON.parse(captureText);
  if (Object.keys(capture).length !== 2 || capture.schemaVersion !== 1 || !Array.isArray(capture.records) || capture.records.length !== 2 ||
      capture.records.some((record, index) => record.cid !== ['962','241'][index])) throw new TypeError('Bounded Chain A cohort required');
  for (const record of capture.records) {
    if ('unavailable' in record) {
      if (Object.keys(record).length !== 2 || Object.keys(record.unavailable).length !== 2 ||
          typeof record.unavailable.code !== 'string' || record.unavailable.code.length > 80 ||
          typeof record.unavailable.message !== 'string' || record.unavailable.message.length > 350) throw new TypeError('Invalid unavailable record');
    } else await projectPubChemCapture(record);
  }
  return JSON.stringify(capture);
}
export async function createChainAServer(captureText) {
  const validatedCapture = await prepareChainACapture(captureText);
  const serveStatic = createStaticModuleHandler(chainAStaticFiles, 'apps/web/chain-a/index.html');
  return createServer(async (request, response) => {
    if (request.method === 'GET' && request.url === '/retained-cohort.json') {
      sendLocalText(response, validatedCapture, 'application/json; charset=utf-8'); return;
    }
    await serveStatic(request, response);
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const port = Number(process.argv[2] ?? 0);
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) throw new RangeError('Invalid port');
  const capturePath = process.argv[3];
  if (!capturePath || !path.isAbsolute(capturePath)) throw new TypeError('Pass the explicit absolute retained cohort path');
  const captureStat = await stat(capturePath);
  if (!captureStat.isFile() || captureStat.size > 262144) throw new RangeError('Retained cohort exceeds the local profile');
  const captureText = await (await import('node:fs/promises')).readFile(capturePath, 'utf8');
  const server = await createChainAServer(captureText);
  server.listen(port, '127.0.0.1', () => console.log('Chain A http://127.0.0.1:' + server.address().port + '/'));
}
