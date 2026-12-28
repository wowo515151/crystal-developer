import { createServer } from 'node:http';
import { readFileSync, realpathSync } from 'node:fs';
import { randomBytes, createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { resolve, relative, sep } from 'node:path';
import { stripTypeScriptTypes } from 'node:module';

const root=realpathSync(fileURLToPath(new URL('../',import.meta.url)));
const entry="tests/projects/molecular-map-storage-browser.mjs";
const modules=[entry,
  "packages/projects/src/native-indexeddb.ts",
  "apps/headless/src/molecular-atom-map-project.mjs",
  "packages/contracts/src/json.ts",
  "packages/imports/src/json.ts",
  "packages/chains/src/sha256.ts",
  "packages/sdk/src/molecular-atom-map.mjs",
  "packages/chains/src/molecular-atom-map-selection.mjs",
  "packages/projects/src/owned-project-contracts.ts",
  "packages/projects/src/store.ts",
  "apps/headless/src/project-research-package.ts",
  "packages/projects/src/research-package.ts",
  "apps/headless/src/project-import-compat.ts",
  "packages/projects/src/research-package-dependencies.ts",
  "packages/projects/src/research-native-synthetic-pack.ts",
  "packages/data/src/pack.ts",
  "apps/headless/src/project-session.ts"
];

// Serve only this static project graph. The optional retained-plane import is
// unreachable for an empty pack inventory and intentionally unavailable here.
const html=`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Atom map storage check</title>
<style>
:root{font:17px/1.55 system-ui,sans-serif;color:#173332;background:#f4f8f7}
main{max-width:40rem;margin:8vh auto;padding:2rem;background:white;border-top:4px solid #146b60}
h1{line-height:1.2;margin:.25em 0}
button{font:inherit;font-weight:600;border:none;border-radius:.35rem;padding:.6em 1em;background:#11695d;color:white;cursor:pointer}
button:disabled{opacity:.65} button:focus-visible{outline:3px solid #96420f;outline-offset:4px}
[role=status]{font-weight:600}li{margin-bottom:.4em}small{color:#456662}
</style></head>
<body><main>
<small>CrystalDeveloper · Local storage diagnostic</small>
<h1>Atom map storage check</h1>
<p>Save a synthetic two-atom proposal and reopen it after reloading. This uses a separate IndexedDB test database. The test leaves a small synthetic record in this browser.</p>
<button disabled type="button">Loading storage adapter…</button>
<p role="status" aria-live="polite">No solver runs or file transfers. The project archive stays in memory.</p>
<ol></ol>
</main><script type="module" src="./${entry}"></script></body></html>`;

export function createStorageCheckHost() {
  const assets=new Map([['',html]]);
  const sourceDigests={};
  for(const file of modules) {
    const target=realpathSync(resolve(root,file));
    if(relative(root,target).split(sep).join('/')!==file) throw Error('Unexpected module path');
    const text=readFileSync(target,'utf8').replaceAll('\r\n','\n');
    sourceDigests[file]=createHash('sha256').update(text).digest('hex');
    const bytes=file.endsWith('.ts') ? stripTypeScriptTypes(text) : text;
    assets.set(file,bytes);
  }
  const prefix='/storage-'+randomBytes(12).toString('hex')+'/';
  const server=createServer((req,res)=>{
    const host='127.0.0.1:'+server.address()?.port;
    const key=req.url?.startsWith(prefix)?req.url.slice(prefix.length):null;
    if(req.method!=='GET' || req.headers.host!==host || !assets.has(key)){
      res.writeHead(404,{'Cache-Control':'no-store'}).end();
      return;
    }
    res.writeHead(200,{
      'Content-Type':key===''?'text/html; charset=utf-8':'text/javascript; charset=utf-8',
      'Cache-Control':'no-store','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer',
      'Cross-Origin-Resource-Policy':'same-origin',
      'Content-Security-Policy':"default-src 'none'; script-src 'self'; style-src 'unsafe-inline'; connect-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"
    });
    res.end(assets.get(key));
  });
  return {server,prefix,sourceDigests};
}

if(process.argv[1] && pathToFileURL(resolve(process.argv[1])).href===import.meta.url){
  if(process.argv.length!==2)throw Error('Run without arguments.');
  const {server,prefix,sourceDigests}=createStorageCheckHost();
  server.listen(0,'127.0.0.1',()=>{
    process.stdout.write('Atom map storage check: http://127.0.0.1:'+server.address().port+prefix+'\n');
    process.stdout.write('Project modules: '+Object.keys(sourceDigests).length+'\n');
  });
  // This test origin has no file, network relay, data upload or control route.
  setTimeout(()=>server.close(),8*60*1000).unref();
}
