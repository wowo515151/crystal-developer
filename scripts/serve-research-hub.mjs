import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { chainAStaticFiles, prepareChainACapture } from './serve-chain-a.mjs';
import { chainEStaticFiles } from './serve-chain-e.mjs';
import { chainDStaticFiles } from './serve-chain-d.mjs';
import { chainFStaticFiles, createChainFRouteHandler } from './serve-chain-f.mjs';
import { campaignStaticFiles } from './serve-chain-campaign.mjs';
import { createPickerRouteHandler, pickerStaticFiles, readRetained } from './serve-pubchem-picker.mjs';
import { createStaticModuleHandler, sendLocalText } from './local-static-host.mjs';

const hubPage = 'apps/web/research-hub/index.html';
/** Compose existing fixed views. A retained cohort is optional and is never fetched. */
export async function createResearchHubServer(captureText, { retained } = {}) {
  const capture = captureText === undefined ? null : await prepareChainACapture(captureText);
  let staged = null, stageGeneration = 0;
  const pickerRoute = createPickerRouteHandler({ retained });
  const files = [...chainAStaticFiles, ...chainDStaticFiles, ...chainEStaticFiles, ...chainFStaticFiles, ...campaignStaticFiles, ...pickerStaticFiles, hubPage, 'apps/web/research-hub/style.css'];
  const serveStatic = createStaticModuleHandler(files, hubPage);
  let server, chainF;
  server = createServer(async (request, response) => {
    const reply = (value, status = 200) => sendLocalText(response, JSON.stringify(value), 'application/json; charset=utf-8', status);
    if (['/chain-f/cases','/chain-f/run','/chain-f/inspect','/chain-f/compare','/chain-f/inspect-comparison'].includes(request.url)) {
      const host = '127.0.0.1:' + server.address()?.port;
      if (request.headers.host !== host || (request.method === 'POST' && request.headers.origin !== 'http://' + host)) {
        reply({ error: { code: 'VALIDATION_FAILED', message: 'Local same-origin request required.' } }, 400); return;
      }
      try {
        chainF ??= createChainFRouteHandler(() => server?.address()?.port);
        const routes = await chainF;
        if (!response.destroyed) await routes.handle(request, response);
      } catch {
        if (!response.destroyed && !response.headersSent)
          reply({ error: { code: 'UNAVAILABLE', message: 'Chain F source unavailable.' } }, 503);
      }
      return;
    }
    if (request.method === 'GET' && request.url === '/picker-capabilities') { reply({ stageChainA: true }); return; }
    if (request.method === 'POST' && request.url === '/stage-chain-a') {
      const host = request.headers.host ?? '';
      if (!/^127\.0\.0\.1:\d+$/.test(host) || request.headers.origin !== 'http://' + host ||
          request.headers['content-type']?.split(';')[0] !== 'application/json') {
        reply({ error: 'Route denied' }, 403); return;
      }
      const generation = ++stageGeneration;
      try {
        const chunks = []; let size = 0;
        for await (const chunk of request) {
          size += chunk.length;
          if (size > 262144) throw new RangeError('Capture exceeds the local profile');
          chunks.push(chunk);
        }
        const prepared = await prepareChainACapture(Buffer.concat(chunks).toString('utf8'));
        if (response.destroyed) return;
        if (generation !== stageGeneration) { reply({ error: 'Stage superseded by a newer request' }, 409); return; }
        staged = prepared;
        reply({ staged: true });
      } catch (error) { reply({ error: String(error.message).slice(0, 200) }, 400); }
      return;
    }
    if (await pickerRoute(request, response)) return;
    if (request.method === 'GET' && request.url === '/pubchem-picker') {
      response.writeHead(302, { Location: '/apps/web/pubchem-picker/index.html', 'Cache-Control': 'no-store' }); response.end(); return;
    }
    if (request.method === 'GET' && request.url === '/chain-a') {
      if (capture === null && staged === null) { sendLocalText(response, 'Stage a capture in the picker or start the hub with an explicit retained Chain A cohort path.', 'text/plain; charset=utf-8', 503); return; }
      response.writeHead(302, { Location: '/apps/web/chain-a/index.html', 'Cache-Control': 'no-store' }); response.end(); return;
    }
    if (request.method === 'GET' && request.url === '/apps/web/chain-a/index.html' && capture === null && staged === null) {
      reply({ error: 'Stage a capture first' }, 404); return;
    }
    if (request.method === 'GET' && request.url === '/retained-cohort.json' && (staged ?? capture) !== null) {
      if (!/^127\.0\.0\.1:\d+$/.test(request.headers.host ?? '')) {
        reply({ error: 'Route denied' }, 403); return;
      }
      sendLocalText(response, staged ?? capture, 'application/json; charset=utf-8'); return;
    }
    await serveStatic(request, response);
  });
  server.on('close', () => { chainF?.then(routes => routes.close()).catch(() => {}); });
  return server;
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const port = Number(process.argv[2] ?? 0), capturePath = process.argv[3];
  if (!Number.isSafeInteger(port) || port < 0 || port > 65535) throw new RangeError('Invalid port');
  let capture;
  if (capturePath !== undefined && capturePath !== '-') {
    if (!path.isAbsolute(capturePath)) throw new TypeError('Pass an explicit absolute retained cohort path');
    const info = await stat(capturePath);
    if (!info.isFile() || info.size > 262144) throw new RangeError('Retained cohort exceeds the local profile');
    capture = await readFile(capturePath, 'utf8');
  }
  const retained = process.argv[4] === undefined ? undefined : await readRetained(process.argv[4]);
  const server = await createResearchHubServer(capture, { retained });
  server.listen(port, '127.0.0.1', () => console.log('Research hub http://127.0.0.1:' + server.address().port + '/'));
}
