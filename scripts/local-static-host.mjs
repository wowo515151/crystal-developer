import { readFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const types = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.ts': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8' };
const localPolicy = "default-src 'self'; script-src 'self'; style-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'";
export function sendLocalText(response, body, type, status = 200, policy = localPolicy) {
  response.writeHead(status, { 'Content-Type': type, 'Cache-Control': 'no-store',
    'Content-Security-Policy': policy,
    'X-Content-Type-Options': 'nosniff' });
  response.end(body);
}
/** Serve only host-declared first-party files. Request paths never become filesystem paths. */
export function createStaticModuleHandler(files, home, policy = localPolicy) {
  const routes = new Map();
  for (const file of files) {
    if (typeof file !== 'string' || !/^(apps\/web|packages|dataviewer)\/[A-Za-z0-9_./-]+$/.test(file) ||
      file.split('/').some(part => !part || part === '.' || part === '..') || !types[path.extname(file)] || path.extname(file) === '.json')
      throw new TypeError('Invalid fixed first-party route');
    routes.set('/' + file, file);
  }
  if (home !== undefined) {
    if (!routes.has('/' + home)) throw new TypeError('Home must be a fixed route');
    routes.set('/', home);
  }
  return async (request, response) => {
    const file = routes.get(request.url ?? '');
    if (request.method !== 'GET' || !file) { response.writeHead(404); response.end(); return; }
    try {
      let body = await readFile(path.join(root, file), 'utf8');
      const ext = path.extname(file);
      if (ext === '.ts') body = stripTypeScriptTypes(body, { mode: 'strip' });
      sendLocalText(response, body, types[ext], 200, policy);
    } catch { response.writeHead(500); response.end(); }
  };
}
