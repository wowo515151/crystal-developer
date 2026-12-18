import { createHash, randomBytes } from 'node:crypto';
import { readFileSync, realpathSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, resolve, relative, sep } from 'node:path';

const check = (condition, message) => { if (!condition) throw new Error(message); };
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const storageFault = process.argv[4] === '--fault=storage-provider';
const packFault = process.argv[4] === '--fault=pack-data';
check((process.argv.length === 4 || (process.argv.length === 5 && (storageFault || packFault))) && /^[a-f0-9]{64}$/.test(process.argv[3]),
  'Usage: node serve-owned-preview.mjs <built-directory> <build-manifest-sha256> [--fault=storage-provider|--fault=pack-data]');
const root = realpathSync(process.argv[2]), bytes = readFileSync(resolve(root, 'workbench-build.json'));
check(hash(bytes) === process.argv[3], 'Build manifest changed');
const manifest = JSON.parse(bytes), routes = new Map();
check(manifest.version === 1 && Array.isArray(manifest.files) && manifest.files.length <= 100, 'Invalid build manifest');
let total = 0;
for (const item of manifest.files) {
  check(typeof item.path === 'string' && /^[A-Za-z0-9_./-]+$/.test(item.path)
    && item.path.split('/').every(part => part && part !== '.' && part !== '..'), 'Invalid artifact path');
  const path = resolve(root, item.path);
  check(relative(root, realpathSync(path)).split(sep).join('/') === item.path, 'Artifact symlink rejected');
  const body = readFileSync(path);
  total += body.length;
  check(total <= 64 * 1024 * 1024 && body.length === item.bytes && hash(body) === item.sha256, 'Artifact changed');
  const type = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
    '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json' }[extname(item.path)]
    ?? (['LICENSE', 'THIRD_PARTY_NOTICES'].includes(item.path) ? 'text/plain; charset=utf-8' : undefined);
  check(type && !routes.has('/' + item.path), 'Unsupported artifact');
  routes.set('/crystal-developer/' + item.path, [type, body]);
}
check(routes.has('/crystal-developer/index.html'), 'Missing workbench');
routes.set('/crystal-developer/', routes.get('/crystal-developer/index.html'));
const packFaultRoute = '/crystal-developer/data-packs/packs/real_v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955/structures/structures_000_bb9b5e88b383c3fc.json';
const packExpectedHash = 'bb9b5e88b383c3fc3dbf77713ec12a29ada764d2484dc906c855097cb81c1dd1';
let faultyBytes;
if (packFault) {
  const original = routes.get(packFaultRoute)?.[1];
  check(original && hash(original) === packExpectedHash, 'Exact pinned structure shard is missing or changed');
  faultyBytes = Buffer.concat([original, Buffer.from(' ')]);
}
const nonce = randomBytes(12).toString('hex'), title = 'Workbench acceptance ' + nonce;
const control = '<!doctype html><html lang="en"><meta charset="utf-8"><title>Isolated workbench check</title>'
  + '<h1>Isolated workbench check</h1><p>Test project title: ' + title + '</p>'
  + '<button id="check">Check fresh database</button><a href="/crystal-developer/" target="_blank">Open workbench</a>'
  + '<button id="cleanup">Delete only this test database</button><pre id="result"></pre>'
  + '<script type="module" src="/__acceptance.mjs"></script></html>';
const controlScript = `
const name = 'crystal-user-projects-v1', title = ${JSON.stringify(title)};
const result = document.getElementById('result');
let fresh = false;
document.getElementById('check').onclick = async () => {
  try {
    const databases = await indexedDB.databases();
    fresh = !databases.some(item => item.name === name);
    result.textContent = fresh ? 'Fresh origin database confirmed.' : 'Database already exists. Stop this check.';
  } catch (error) { result.textContent = String(error); }
};
document.getElementById('cleanup').onclick = async () => {
  try {
    if (!fresh) throw new Error('Fresh database check was not confirmed');
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open(name);
      request.onupgradeneeded = () => { request.transaction.abort(); };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('Database blocked'));
    });
    let rows;
    try {
      rows = await new Promise((resolve, reject) => {
        const tx = db.transaction('projects', 'readonly'), request = tx.objectStore('projects').getAll();
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    } finally { db.close(); }
    if (rows.length !== 1 || JSON.parse(rows[0].text).title !== title) {
      throw new Error('Database does not contain exactly the named test project; retained');
    }
    await new Promise((resolve, reject) => {
      const request = indexedDB.deleteDatabase(name);
      request.onsuccess = resolve;
      request.onerror = () => reject(request.error);
      request.onblocked = () => { result.textContent = 'Waiting for the test workbench to close…'; };
    });
    fresh = false; result.textContent = 'Named test database deleted.';
  } catch (error) { result.textContent = String(error); }
};
`;
routes.set('/__acceptance', ['text/html; charset=utf-8', Buffer.from(control)]);
routes.set('/__acceptance.mjs', ['text/javascript; charset=utf-8', Buffer.from(controlScript)]);
const server = createServer((request, response) => {
  const route = (request.method === 'GET' || request.method === 'HEAD') && routes.get(request.url);
  const isolatedAsset = storageFault && Boolean(route) && request.url.startsWith('/crystal-developer/');
  const policy = isolatedAsset
    ? "sandbox allow-scripts; default-src 'self'; script-src 'self'; connect-src 'self'; style-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'"
    : "default-src 'self'; script-src 'self'; connect-src 'self' https://pubchem.ncbi.nlm.nih.gov https://www.crystallography.net; style-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
  response.writeHead(route ? 200 : 404, {
    'Content-Type': route ? route[0] : 'text/plain; charset=utf-8',
    'Content-Security-Policy': policy,
    ...(isolatedAsset ? { 'Access-Control-Allow-Origin': 'null' } : {}),
    'X-Content-Type-Options': 'nosniff', 'Cache-Control': 'no-store',
  });
  response.end(route && request.method === 'GET' ? (packFault && request.url === packFaultRoute ? faultyBytes : route[1]) : undefined);
});
server.listen(0, '127.0.0.1', () => {
  process.stdout.write(JSON.stringify({ url: 'http://127.0.0.1:' + server.address().port + '/__acceptance',
    title, pid: process.pid, buildManifestSHA256: process.argv[3], mode: storageFault ? 'storage-provider' : packFault ? 'pack-data' : 'normal',
    ...(packFault ? { faultRoute: packFaultRoute, expectedSHA256: packExpectedHash, servedSHA256: hash(faultyBytes) } : {}) }) + '\n');
});
