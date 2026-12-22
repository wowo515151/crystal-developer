import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { createExactChainFHost } from './chain-f-exact-host.mjs';
import { handleExactChainF } from './chain-f-exact-http.mjs';

/** Loopback-only host for the existing declared Chain F routes. */
export async function createChainFReplayServer({ fixtureNonce, report } = {}) {
  let server;
  const exact = await createExactChainFHost();
  const { createChainFRouteHandler } = await import('./serve-chain-f.mjs');
  const routes = await createChainFRouteHandler(() => server?.address()?.port);
  const files = new Map([
    ['/', ['apps/web/chain-f/replay.html', 'text/html; charset=utf-8']],
    ['/replay-view.mjs', ['apps/web/chain-f/replay-view.mjs', 'text/javascript; charset=utf-8']],
    ['/exact-console.mjs', ['apps/web/native-command-console/exact.mjs', 'text/javascript; charset=utf-8']],
    ['/replay.mjs', ['apps/web/chain-f/replay.mjs', 'text/javascript; charset=utf-8']]
  ]);
  if (fixtureNonce && report) for (const file of [
    'apps/web/chain-f/view.mjs', 'apps/web/chain-f/replay.mjs', 'apps/web/project-feedback.mjs',
    'packages/chains/src/chain-f-controller.ts'
  ]) files.set('/' + file, [file, 'text/javascript; charset=utf-8']);
  if (fixtureNonce && report) files.set('/fixture.mjs', ['apps/web/chain-f/replay-fixture.mjs', 'text/javascript; charset=utf-8']);
  server = createServer(async (req, res) => {
    const host = '127.0.0.1:' + server.address()?.port;
    if (req.headers.host !== host) { res.writeHead(400); res.end(); return; }
    if (await handleExactChainF(req, res, host, exact)) return;
    if (fixtureNonce && report && req.method === 'POST' && req.url === '/__fixture' &&
      req.headers.origin === 'http://' + host && req.headers['x-fixture-nonce'] === fixtureNonce) {
      try {
        let body = ''; for await (const chunk of req) { body += chunk; if (body.length > 8192) throw Error(); }
        const result = JSON.parse(body); res.writeHead(200); res.end(); report(result);
      } catch { res.writeHead(400); res.end(); }
      return;
    }
    if (await routes.handle(req, res)) return;
    const file = files.get(req.url?.split('?')[0]);
    if (req.method !== 'GET' || !file || (req.url.includes('?') && !(fixtureNonce && req.url === '/?nonce=' + fixtureNonce))) {
      res.writeHead(404); res.end(); return;
    }
    try {
      let bytes = await readFile(new URL('../' + file[0], import.meta.url));
      if (file[0].endsWith('.ts')) {
        const { stripTypeScriptTypes } = await import('node:module');
        bytes = Buffer.from(stripTypeScriptTypes(bytes.toString('utf8'), { mode: 'strip' }));
      }
      if (fixtureNonce && req.url === '/?nonce=' + fixtureNonce) bytes = Buffer.from(bytes.toString('utf8').replace('</body>', '<script type="module" src="/fixture.mjs"></script></body>'));
      res.writeHead(200, { 'Content-Type': file[1], 'Cache-Control': 'no-store',
        'Content-Security-Policy': "default-src 'self'; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'" });
      res.end(bytes);
    } catch { res.writeHead(500); res.end(); }
  });
  server.on('close', () => { routes.close(); exact.close(); });
  return server;
}
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const server = await createChainFReplayServer();
  server.listen(0, '127.0.0.1', () => console.log('Chain F recalculation http://127.0.0.1:' + server.address().port + '/'));
}
