import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { stat } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';
import { projectPubChemCapture } from '../packages/chains/src/chain-a-study.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
// Fixed routes only. The browser receives the same first-party sources used by the native checks.
const files = [
  'apps/web/chain-a/index.html', 'apps/web/chain-a/entry.mjs', 'apps/web/chain-a/style.css',
  'packages/chains/src/chain-a-controller.ts', 'packages/chains/src/chain-a-study.ts',
  'packages/chains/src/chain-a.ts', 'packages/chains/src/chain-executor.ts', 'packages/chains/src/sha256.ts',
  'packages/contracts/src/json.ts', 'packages/imports/src/json.ts', 'packages/runner/src/scheduler.ts',
  'packages/projects/src/owned-project-contracts.ts', 'packages/projects/src/store.ts', 'packages/projects/src/research-package.ts',
  'dataviewer/solvers/adapters/first-party-pair-distance-histogram-core.mjs',
  'dataviewer/solvers/adapters/first-party-pair-distance-histogram-contract.mjs',
  'dataviewer/solvers/adapter-contract.mjs', 'dataviewer/solvers/adapters/molstar-view-contract.mjs'
];
const routes = new Map(files.map(file => ['/' + file, file]));
routes.set('/', 'apps/web/chain-a/index.html');
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.ts': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8' };
export async function createChainAServer(captureText) {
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
  const validatedCapture = JSON.stringify(capture);
  return createServer(async (request, response) => {
    if (request.method === 'GET' && request.url === '/retained-cohort.json') {
      try {
        response.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
          'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
          'X-Content-Type-Options': 'nosniff' });
        response.end(validatedCapture); return;
      } catch { response.writeHead(500); response.end(); return; }
    }
    const file = routes.get(request.url ?? '');
    if (request.method !== 'GET' || !file) { response.writeHead(404); response.end(); return; }
    try {
      let body = await readFile(path.join(root, file), 'utf8');
      const ext = path.extname(file);
      if (ext === '.ts') body = stripTypeScriptTypes(body, { mode: 'strip' });
      response.writeHead(200, { 'Content-Type': types[ext], 'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
        'X-Content-Type-Options': 'nosniff' });
      response.end(body);
    } catch { response.writeHead(500); response.end(); }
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
