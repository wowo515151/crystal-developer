import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { stripTypeScriptTypes } from 'node:module';
import { request } from 'node:http';
import { dirname, join } from 'node:path';
import { tmpdir } from 'node:os';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { rewriteOwnedModule } from '../scripts/build-owned-workbench.mjs';
import { bandSliceModules, createBandSliceFiles, createBandSliceServer } from '../scripts/serve-band-slice.mjs';

function makeStaticBuild(parent) {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const sourceModules = [
    ...bandSliceModules.filter(name=>name.endsWith('.mjs')),
    'packages/core/src/structures.ts', 'packages/projects/src/owned-project-contracts.ts',
    'packages/projects/src/store.ts',
    'packages/imports/src/json.ts', 'packages/contracts/src/json.ts', 'packages/chains/src/sha256.ts',
  ];
  const allowed = new Set(sourceModules);
  const files = new Map([
    ['index.html', Buffer.from('<!doctype html><section id="band-slice"><p>Static fixture</p></section>')],
    ['apps/web/owned-workbench/entry.mjs', Buffer.from('export {};\n')],
    ['apps/web/owned-workbench/workbench.css', Buffer.from('main { display: block; }\n')],
    ['LICENSE', Buffer.from('Local test fixture.\n')],
    ['THIRD_PARTY_NOTICES', Buffer.from('Local test fixture.\n')],
  ]);
  for (const path of sourceModules) {
    const bytes = readFileSync(join(root, path));
    const outputPath = path.endsWith('.ts') ? path.slice(0, -3) + '.js' : path;
    const text = path.endsWith('.ts') ? stripTypeScriptTypes(bytes.toString('utf8'), { mode: 'strip' }) : bytes.toString('utf8');
    files.set(outputPath, Buffer.from(rewriteOwnedModule(text, path, allowed)));
  }
  const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
  const manifest = Buffer.from(JSON.stringify({ version: 1, files: [...files].map(([path, bytes]) =>
    ({ path, bytes: bytes.length, sha256: sha256(bytes) })) }, null, 2) + '\n');
  const output = join(parent, 'build');
  mkdirSync(output);
  for (const [path, bytes] of files) {
    const target = join(output, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes, { flag: 'wx' });
  }
  writeFileSync(join(output, 'workbench-build.json'), manifest, { flag: 'wx' });
  return { output, manifestSHA256: sha256(manifest) };
}

test('isolated band reader statically serves the complete exact module closure', t => {
  const dir = mkdtempSync(join(tmpdir(), 'cd-band-static-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const build = makeStaticBuild(dir);
  assert.throws(() => createBandSliceFiles(build.output, '0'.repeat(64)), /manifest changed/);
  const files = createBandSliceFiles(build.output, build.manifestSHA256);
  assert.deepEqual(bandSliceModules, [
    'apps/web/owned-workbench/band-slice-view.mjs',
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
    'packages/imports/src/json.js',
    'packages/contracts/src/json.js',
    'packages/chains/src/sha256.js',
  ]);
  const allowedRoutes = new Set([
    '/', '/start.mjs', ...bandSliceModules.map(path => '/' + path),
    '/apps/web/owned-workbench/workbench.css', '/LICENSE', '/THIRD_PARTY_NOTICES',
  ]);
  assert.deepEqual([...files.keys()].sort(), [...allowedRoutes].sort());
  const reached = new Set();
  function traverse(path) {
    if (reached.has(path)) return;
    reached.add(path);
    const item = files.get(path);
    assert.ok(item, 'missing static reader route: ' + path);
    assert.match(item.type, /^text\/javascript/);
    for (const [, specifier] of item.body.toString('utf8').matchAll(
      /^import\s+[^;]*?\sfrom\s+['"]([^'"]+)['"]/gm)) {
      const destination = new URL(specifier, 'http://band-reader.invalid' + path);
      assert.equal(destination.origin, 'http://band-reader.invalid');
      traverse(destination.pathname + destination.search);
    }
  }
  traverse('/start.mjs');
  assert.deepEqual([...reached].sort(), [
    '/start.mjs', ...bandSliceModules.map(path => '/' + path),
  ].sort());
  assert.equal(files.get('/').type, 'text/html; charset=utf-8');
  assert.equal((files.get('/').body.toString('utf8').match(/<script\b/g) ?? []).length, 1);
  for (const absent of ['/workbench-build.json', '/apps/web/owned-workbench/entry.mjs',
    '/dataviewer/solvers/adapters/gpujs-matmul-worker.js']) assert.equal(files.has(absent), false);
});

test('isolated band reader serves only the slice graph and rejects network submission routes', async t => {
  const dir = mkdtempSync(join(tmpdir(),'cd-band-preview-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const build = makeStaticBuild(dir);
  assert.throws(()=>createBandSliceServer(build.output,'0'.repeat(64)),/manifest changed/);
  const server = createBandSliceServer(build.output,build.manifestSHA256);
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>server.close());
  const port=server.address().port;
  async function read(path,method='GET',host='127.0.0.1:'+port) {
    const req=request({host:'127.0.0.1',port,path,headers:{host},method,signal:AbortSignal.timeout(3000)});
    const result=once(req,'response');
    req.end();
    const [response]=await result;
    const chunks=[];
    for await(const chunk of response) chunks.push(chunk);
    return {code:response.statusCode,headers:response.headers,text:Buffer.concat(chunks).toString('utf8')};
  }
  const page = await read('/');
  assert.equal(page.code,200);
  assert.match(page.headers['content-security-policy'],/connect-src 'none'/);
  assert.match(page.headers['content-security-policy'],/form-action 'none'/);
  assert.match(page.text,/id="band-slice"/);
  assert.doesNotMatch(page.text,/hosted-gpujs|entry\.mjs|<form/);
  assert.equal((page.text.match(/<script\b/g)??[]).length,1);
  const reached=new Set();
  async function traverse(path) {
    if (reached.has(path)) return;
    reached.add(path);
    const reply=await read(path);
    assert.equal(reply.code,200,path);
    assert.match(reply.headers['content-type'],/^text\/javascript/);
    for (const [,specifier] of reply.text.matchAll(/^import\s+[^;]*?\sfrom\s+['"]([^'"]+)['"]/gm)) {
      const dest=new URL(specifier,'http://127.0.0.1:'+port+path);
      assert.equal(dest.origin,'http://127.0.0.1:'+port);
      await traverse(dest.pathname+dest.search);
    }
  }
  await traverse('/start.mjs');
  assert.deepEqual(reached,new Set(['/start.mjs',...bandSliceModules.map(path=>'/'+path)]));
  for(const path of ['/LICENSE','/THIRD_PARTY_NOTICES','/apps/web/owned-workbench/workbench.css'])
    assert.equal((await read(path)).code,200);
  for(const path of ['/workbench-build.json','/apps/web/owned-workbench/entry.mjs',
    '/dataviewer/solvers/adapters/gpujs-matmul-worker.js','/start.mjs?extra','/../start.mjs'])
    assert.equal((await read(path)).code,404,path);
  assert.equal((await read('/','POST')).code,404);
  assert.equal((await read('/','GET','untrusted.invalid')).code,404);
  assert.equal((await read('/','HEAD')).text,'');
});
