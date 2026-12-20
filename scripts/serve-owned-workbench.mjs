import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, realpathSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';

// Static output only. These bounds cover the current 155 manifest entries and
// approximately 2.3 MiB of output, with bounded room for additional owned assets.
export const ownedServingLimits = Object.freeze({ files: 256, bytes: 64 * 1024 * 1024, manifestBytes: 256 * 1024 });
export const ownedWorkbenchPort = 4173;
const check = (condition, message) => { if (!condition) throw new Error(message); };
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const types = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json' };
const policy = "default-src 'self'; script-src 'self'; connect-src 'self' https://pubchem.ncbi.nlm.nih.gov https://www.crystallography.net https://nomad-lab.eu; style-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
function ownedPath(path) {
  return typeof path === 'string' && /^[A-Za-z0-9_./-]+$/.test(path) &&
    path.split('/').every(part => part && part !== '.' && part !== '..') &&
    (['index.html', 'LICENSE', 'THIRD_PARTY_NOTICES'].includes(path) ||
      /^(apps\/(web|headless)|packages|dataviewer|data-packs|literature-pipeline|recipe-pipeline|reference-pipeline|solar-reference)\//.test(path));
}
function readContained(root, name, limit) {
  const path = resolve(root, name);
  check(relative(root, realpathSync(path)).split(sep).join('/') === name, 'Artifact symlink or escape rejected');
  const stat = lstatSync(path);
  check(stat.isFile() && stat.size <= limit, 'Artifact size or kind rejected');
  const bytes = readFileSync(path);
  check(bytes.length === stat.size, 'Artifact changed during read');
  return bytes;
}
/** Serve a pinned static build from a fixed in-memory route table. */
export function createOwnedWorkbenchServer(directory, expectedSHA256) {
  check(typeof directory === 'string' && directory.length > 0 && /^[a-f0-9]{64}$/.test(expectedSHA256), 'A build directory and manifest SHA-256 are required');
  const root = realpathSync(resolve(directory));
  check(root === resolve(directory) && lstatSync(root).isDirectory(), 'Build directory symlink rejected');
  const manifestBytes = readContained(root, 'workbench-build.json', ownedServingLimits.manifestBytes);
  check(hash(manifestBytes) === expectedSHA256, 'Build manifest changed');
  const manifest = JSON.parse(manifestBytes.toString('utf8')), routes = new Map();
  check(manifest.version === 1 && Array.isArray(manifest.files) && manifest.files.length > 0 &&
    manifest.files.length <= ownedServingLimits.files, 'Invalid build manifest');
  let total = 0;
  for (const item of manifest.files) {
    check(ownedPath(item.path) && Number.isSafeInteger(item.bytes) && item.bytes >= 0 &&
      /^[a-f0-9]{64}$/.test(item.sha256) && !routes.has('/crystal-developer/' + item.path), 'Invalid artifact entry');
    const type = types[extname(item.path)] ??
      (['LICENSE', 'THIRD_PARTY_NOTICES'].includes(item.path) ? 'text/plain; charset=utf-8' : undefined);
    total += item.bytes;
    check(type && total <= ownedServingLimits.bytes, 'Artifact type or total size rejected');
    const body = readContained(root, item.path, item.bytes);
    check(body.length === item.bytes && hash(body) === item.sha256, 'Artifact changed');
    routes.set('/crystal-developer/' + item.path, { type, body });
  }
  const index = routes.get('/crystal-developer/index.html');
  check(index && routes.has('/crystal-developer/apps/web/owned-workbench/entry.mjs'), 'Missing workbench entry');
  routes.set('/crystal-developer/', index);
  const server = createServer((request, response) => {
    const address = server.address();
    const host = address && typeof address === 'object' ? '127.0.0.1:' + address.port : '';
    const route = request.headers.host === host && ['GET', 'HEAD'].includes(request.method) && routes.get(request.url);
    response.writeHead(route ? 200 : 404, {
      'Content-Type': route ? route.type : 'text/plain; charset=utf-8', 'Content-Security-Policy': policy,
      'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store'
    });
    response.end(route && request.method === 'GET' ? route.body : undefined);
  });
  return { server, files: manifest.files.length, bytes: total, manifestSHA256: expectedSHA256 };
}
if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  check(process.argv.length === 4, 'Usage: node scripts/serve-owned-workbench.mjs <built-directory> <manifest-sha256>');
  const { server, files, bytes, manifestSHA256 } = createOwnedWorkbenchServer(process.argv[2], process.argv[3]);
  // A stable origin preserves the browser's IndexedDB project location across
  // restarts. An occupied port fails instead of silently changing that origin.
  server.listen(ownedWorkbenchPort, '127.0.0.1', () => {
    process.stdout.write(JSON.stringify({ url: 'http://127.0.0.1:' + server.address().port + '/crystal-developer/',
      files, bytes, manifestSHA256 }) + '\n');
  });
}
