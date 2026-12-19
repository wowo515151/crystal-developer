import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { chainAStaticFiles, prepareChainACapture } from './serve-chain-a.mjs';
import { chainEStaticFiles } from './serve-chain-e.mjs';
import { chainDStaticFiles } from './serve-chain-d.mjs';
import { campaignStaticFiles } from './serve-chain-campaign.mjs';
import { createStaticModuleHandler, sendLocalText } from './local-static-host.mjs';

const hubPage = 'apps/web/research-hub/index.html';
/** Compose existing fixed views. A retained cohort is optional and is never fetched. */
export async function createResearchHubServer(captureText) {
  const capture = captureText === undefined ? null : await prepareChainACapture(captureText);
  const files = [...chainAStaticFiles, ...chainDStaticFiles, ...chainEStaticFiles, ...campaignStaticFiles, hubPage, 'apps/web/research-hub/style.css']
    .filter(file => capture !== null || file !== 'apps/web/chain-a/index.html');
  const serveStatic = createStaticModuleHandler(files, hubPage);
  return createServer(async (request, response) => {
    if (request.method === 'GET' && request.url === '/chain-a') {
      if (capture === null) { sendLocalText(response, 'Start the hub with an explicit retained Chain A cohort path.', 'text/plain; charset=utf-8', 503); return; }
      response.writeHead(302, { Location: '/apps/web/chain-a/index.html', 'Cache-Control': 'no-store' }); response.end(); return;
    }
    if (request.method === 'GET' && request.url === '/retained-cohort.json' && capture !== null) {
      sendLocalText(response, capture, 'application/json; charset=utf-8'); return;
    }
    await serveStatic(request, response);
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const port = Number(process.argv[2] ?? 0), capturePath = process.argv[3];
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) throw new RangeError('Invalid port');
  let capture;
  if (capturePath !== undefined) {
    if (!path.isAbsolute(capturePath)) throw new TypeError('Pass an explicit absolute retained cohort path');
    const info = await stat(capturePath);
    if (!info.isFile() || info.size > 262144) throw new RangeError('Retained cohort exceeds the local profile');
    capture = await readFile(capturePath, 'utf8');
  }
  const server = await createResearchHubServer(capture);
  server.listen(port, '127.0.0.1', () => console.log('Research hub http://127.0.0.1:' + server.address().port + '/'));
}
