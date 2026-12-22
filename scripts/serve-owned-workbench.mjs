import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { verifyOwnedWorkbenchBuild } from './verify-owned-workbench-build.mjs';
import { handleExactChainF } from './chain-f-exact-http.mjs';

export { ownedServingLimits } from './verify-owned-workbench-build.mjs';
export const ownedWorkbenchPort = 4173;
const check = (condition, message) => { if (!condition) throw new Error(message); };
const policy = "default-src 'self'; script-src 'self'; connect-src 'self' https://pubchem.ncbi.nlm.nih.gov https://www.crystallography.net https://nomad-lab.eu; style-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
/** Serve a pinned static build from a fixed in-memory route table. */
export function createOwnedWorkbenchServer(directory, expectedSHA256, exact = null) {
  const { routes, files, bytes, manifestSHA256 } = verifyOwnedWorkbenchBuild(directory, expectedSHA256);
  const server = createServer(async (request, response) => {
    const address = server.address();
    const host = address && typeof address === 'object' ? '127.0.0.1:' + address.port : '';
    if (await handleExactChainF(request, response, host, exact)) return;
    const route = request.headers.host === host && ['GET', 'HEAD'].includes(request.method) && routes.get(request.url);
    response.writeHead(route ? 200 : 404, {
      'Content-Type': route ? route.type : 'text/plain; charset=utf-8', 'Content-Security-Policy': policy,
      'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store'
    });
    response.end(route && request.method === 'GET' ? route.body : undefined);
  });
  if (exact) server.on('close', () => exact.close());
  return { server, files, bytes, manifestSHA256 };
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  check(process.argv.length === 4, 'Usage: node scripts/serve-owned-workbench.mjs <built-directory> <manifest-sha256>');
  const { createExactChainFHost } = await import('./chain-f-exact-host.mjs');
  const exact = await createExactChainFHost();
  const { server, files, bytes, manifestSHA256 } = createOwnedWorkbenchServer(process.argv[2], process.argv[3], exact);
  // A stable origin preserves the browser's IndexedDB project location across
  // restarts. An occupied port fails instead of silently changing that origin.
  server.listen(ownedWorkbenchPort, '127.0.0.1', () => {
    process.stdout.write(JSON.stringify({ url: 'http://127.0.0.1:' + server.address().port + '/crystal-developer/',
      files, bytes, manifestSHA256 }) + '\n');
  });
}
