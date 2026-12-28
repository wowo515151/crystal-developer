import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { createOwnedWorkbenchServer } from '../scripts/serve-owned-workbench.mjs';
import { verifyHostedWorkbenchBuild } from '../scripts/verify-owned-workbench-build.mjs';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const optional = ['dataviewer/solvers/adapters/openchemlib-worker.mjs',
  'assets/solvers/openchemlib.js', 'assets/solvers/resources.json', 'assets/solvers/openchemlib-LICENSE.txt'];

// Only inert marker text is needed to exercise the package and HTTP boundaries.
function fixture(t, extras = []) {
  const parent = realpathSync(new URL('../', import.meta.url));
  const output = mkdtempSync(join(parent, 'owned-serving-test-'));
  t.after(() => {
    assert.equal(realpathSync(output), output);
    assert.equal(dirname(output), parent);
    rmSync(output, { recursive:true, force:true });
  });
  const files = ['index.html','apps/web/owned-workbench/entry.mjs',...extras].map(path => {
    const body = Buffer.from('fixture ' + path);
    mkdirSync(dirname(join(output,path)), { recursive:true });
    writeFileSync(join(output,path),body,{ flag:'wx' });
    return { path, bytes:body.length, sha256:hash(body) };
  });
  const body = Buffer.from(JSON.stringify({ version:1, files }));
  writeFileSync(join(output,'workbench-build.json'),body,{ flag:'wx' });
  return { output, files:files.length + 1, manifestSHA256:hash(body), body };
}

test('binds both worker variants to separate preselected digests and checks the emitted total', t => {
  const base = fixture(t), full = fixture(t,optional);
  const pins = { withoutOpenChemLib:base.manifestSHA256, withOpenChemLib:full.manifestSHA256 };
  assert.equal(verifyHostedWorkbenchBuild(base,pins).files,2);
  assert.equal(verifyHostedWorkbenchBuild(full,pins).files,6);
  assert.throws(() => verifyHostedWorkbenchBuild(base,{}),/distinct reviewed/);
  assert.throws(() => verifyHostedWorkbenchBuild(base,{...pins,withOpenChemLib:base.manifestSHA256}),/distinct reviewed/);
  assert.throws(() => verifyHostedWorkbenchBuild(full,{...pins,withOpenChemLib:'a'.repeat(64)}),/digest mismatch/);
  assert.throws(() => verifyHostedWorkbenchBuild({...base,files:2},pins),/one manifest/);
  for (const missing of optional) {
    const partial = fixture(t,optional.filter(path => path !== missing));
    assert.throws(() => verifyHostedWorkbenchBuild(partial,pins),/Incomplete OCL runtime/);
  }
  assert.equal(verifyHostedWorkbenchBuild(base,{withoutOpenChemLib:base.manifestSHA256},['withoutOpenChemLib']).variant,
    'withoutOpenChemLib');
  assert.throws(() => verifyHostedWorkbenchBuild(full,{withoutOpenChemLib:base.manifestSHA256},['withoutOpenChemLib']),
    /outside active policy/);
  assert.throws(() => verifyHostedWorkbenchBuild(base,{withoutOpenChemLib:'2ab337c355460baba25346ca07b591f31b86eeaeab03516a46b74827febbc525'},
    ['withoutOpenChemLib']),/digest mismatch/);
});

test('both manifest URLs return verified JSON for GET and empty HEAD, with exact host and path', async t => {
  const built = fixture(t);
  const { server } = createOwnedWorkbenchServer(built.output,built.manifestSHA256);
  // Exercise the registered handler without binding a socket or starting the native replay CLI.
  server.address = () => ({ port:4173 });
  const [handle] = server.listeners('request');
  async function read(url,method,host='127.0.0.1:4173') {
    const result = {};
    await handle({url,method,headers:{host}}, {
      writeHead(status,headers) { Object.assign(result,{status,headers}); },
      end(body) { result.body=body; }
    });
    return result;
  }
  for (const path of ['/workbench-build.json','/crystal-developer/workbench-build.json']) {
    for (const method of ['GET','HEAD']) {
      const response = await read(path,method);
      assert.equal(response.status,200);
      assert.equal(response.headers['Content-Type'],'application/json');
      assert.equal(response.headers['Cache-Control'],'no-store');
      assert.equal(response.headers['X-Content-Type-Options'],'nosniff');
      assert.deepEqual(response.body,method==='GET' ? built.body : undefined);
      assert.equal((await read(path,method,'example.invalid')).status,404);
      assert.equal((await read(path+'?x=1',method)).status,404);
      assert.equal((await read(path+'.unknown',method)).status,404);
    }
    assert.equal((await read(path,'POST')).status,404);
  }
});
