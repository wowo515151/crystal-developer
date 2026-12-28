import { createServer } from 'node:http';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { verifyOwnedWorkbenchBuild } from './verify-owned-workbench-build.mjs';

// Keep the reader on a separate origin without the full workbench bootstrap,
// project storage, provider calls, solver adapters, or command endpoints.
const panel = 'apps/web/owned-workbench/band-slice-view.mjs';
export const bandSliceModules = Object.freeze([
  panel,
  'packages/sdk/src/materials-project-bands.mjs',
  'packages/sdk/src/materials-project-energy-only-band-velocity.mjs',
  'packages/sdk/src/refined-band-velocity.mjs',
  'packages/sdk/src/materials-project-projection-order.mjs',
  'packages/sdk/src/materials-project-band-pair.mjs',
  'packages/sdk/src/materials-project-band-package.mjs',
  'packages/sdk/src/materials-project-band-custody.mjs',
  'packages/core/src/structures.js',
  'packages/projects/src/owned-project-contracts.js',
  'packages/projects/src/store.js',
  'packages/imports/src/json.js', 'packages/contracts/src/json.js', 'packages/chains/src/sha256.js'
]);
const policy = "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'none'; " +
  "form-action 'none'; base-uri 'none'; object-src 'none'; frame-ancestors 'none'";

export function createBandSliceFiles(directory, expectedSHA256) {
  const { routes } = verifyOwnedWorkbenchBuild(directory,expectedSHA256);
  const source = routes.get('/crystal-developer/').body.toString('utf8');
  const sections = [...source.matchAll(/<section id="band-slice"[^>]*>[\s\S]*?<\/section>/g)];
  if (sections.length!==1 || /<(?:script|form|iframe|object|embed|img|link|style)\b/i.test(sections[0][0]))
    throw Error('Review band slice markup');
  const files = new Map();
  for (const path of [...bandSliceModules,'apps/web/owned-workbench/workbench.css','LICENSE','THIRD_PARTY_NOTICES']) {
    const item = routes.get('/crystal-developer/'+path);
    if (!item) throw Error('Missing band reader member: '+path);
    files.set('/'+path,item);
  }
  const html = '<!doctype html><html lang="en"><head><meta charset="utf-8">' +
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    '<title>Band slice · CrystalDeveloper</title>' +
    '<link rel="stylesheet" href="/apps/web/owned-workbench/workbench.css"></head>' +
    '<body><main><h1>Band slice</h1>' + sections[0][0] +
    '<footer><a href="/LICENSE">License</a> · <a href="/THIRD_PARTY_NOTICES">Third-party notices</a></footer>' +
    '</main><script type="module" src="/start.mjs"></script></body></html>';
  files.set('/',{type:'text/html; charset=utf-8',body:Buffer.from(html)});
  files.set('/start.mjs',{type:'text/javascript; charset=utf-8',body:Buffer.from(
    "import { mountBandSlice } from '/"+panel+"';\nmountBandSlice(document.getElementById('band-slice'));\n")});
  return files;
}

export function createBandSliceServer(directory, expectedSHA256) {
  const files = createBandSliceFiles(directory, expectedSHA256);
  const server = createServer((request,response)=>{
    const address = server.address();
    const host = address && typeof address==='object' ? '127.0.0.1:'+address.port : '';
    const route = request.headers.host===host && ['GET','HEAD'].includes(request.method) && files.get(request.url);
    response.writeHead(route ? 200 : 404,{
      'Content-Type':route ? route.type : 'text/plain; charset=utf-8',
      'Content-Security-Policy':policy, 'Referrer-Policy':'no-referrer', 'Cache-Control':'no-store',
      'X-Content-Type-Options':'nosniff', 'Cross-Origin-Resource-Policy':'same-origin'
    });
    response.end(route && request.method==='GET' ? route.body : undefined);
  });
  return server;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url) {
  if (process.argv.length!==4) throw Error('Usage: node scripts/serve-band-slice.mjs <build-directory> <manifest-sha256>');
  const server = createBandSliceServer(process.argv[2],process.argv[3]);
  server.listen(0,'127.0.0.1',()=>console.log('http://127.0.0.1:'+server.address().port+'/'));
}
