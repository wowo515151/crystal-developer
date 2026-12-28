import { get } from 'node:http';
import assert from 'node:assert/strict';
import test from 'node:test';
import { posix } from 'node:path';
import { stripTypeScriptTypes } from 'node:module';
import { createStorageCheckHost } from '../../scripts/serve-molecular-storage-check.mjs';

test('the diagnostic serves only a bounded graph and refuses relay, cross-origin and write requests',()=>{
  const {server,prefix,sourceDigests}=createStorageCheckHost();
  assert.equal(server.listening,false);
  const host='127.0.0.1:28001';
  server.address=()=>({port:28001});
  function get(url,{method='GET',address=host}={}){
    const reply={writeHead(status,headers){this.status=status;this.headers=headers;return this;},
      end(body){this.body=body;}};
    server.emit('request',{url,method,headers:{host:address}},reply);
    return reply;
  }
  const home=get(prefix);
  assert.equal(home.status,200);
  assert.match(home.headers['Content-Security-Policy'],/connect-src 'none'/);
  assert.match(home.body,/Atom map storage check/);
  for(const rejection of [get('/'),get(prefix+'../package.json'),get(prefix+'package.json'),
    get(prefix+'%2e%2e/'),get(prefix,{method:'POST'}),get(prefix,{address:'unrelated.invalid'})]){
    assert.equal(rejection.status,404);
    assert.equal(rejection.body,undefined);
  }
  const entry=home.body.match(/src="\.\/([^"]+)"/)[1];
  const matched=new Set();
  function checkModule(name) {
    if(matched.has(name))return;
    matched.add(name);
    assert.match(sourceDigests[name],/^[0-9a-f]{64}$/);
    const module=get(prefix+name);
    assert.equal(module.status,200,name);
    assert.match(module.headers['Content-Type'],/^text\/javascript/);
    assert.equal(module.headers['Cache-Control'],'no-store');
    assert.doesNotMatch(module.body,/^(?:import|export) type /m);
    if(name.endsWith('.ts'))assert.equal(stripTypeScriptTypes(module.body),module.body);
    for(const m of module.body.matchAll(/(?:\bfrom\s*|^import\s*)['"]([^'"]+)['"]/gm)){
      assert.match(m[1],/^\.{1,2}\//);
      checkModule(posix.join(posix.dirname(name),m[1]));
    }
  }
  checkModule(entry);
  assert.deepEqual([...matched].sort(),Object.keys(sourceDigests).sort());
  assert.ok(matched.has('packages/projects/src/native-indexeddb.ts'));
  assert.ok(matched.has('apps/headless/src/molecular-atom-map-project.mjs'));
  assert.equal([...matched].some(name=>/solver|provider|third-party|vendor|node_modules/.test(name)),false);
  assert.equal(get(prefix+'apps/headless/src/retained-plane-project.ts').status,404);
});

test('the bounded host delivers the fixture and storage modules on its own loopback port',async()=>{
  const {server,prefix,sourceDigests}=createStorageCheckHost();
  await new Promise((resolve,reject)=>{
    server.once('error',reject);
    server.listen(0,'127.0.0.1',resolve);
  });
  try {
    const {address,port}=server.address();
    assert.equal(address,'127.0.0.1');
    const inspect=resource=>new Promise((resolve,reject)=>{
      const response=get({host:address,port,path:prefix+resource,agent:false,timeout:3000},res=>{
        const bytes=[];
        res.on('data',part=>bytes.push(part));
        res.on('end',()=>resolve({status:res.statusCode,body:Buffer.concat(bytes).toString('utf8')}));
        res.on('error',reject);
      });
      response.on('timeout',()=>response.destroy(new Error('LOCAL_CHECK_TIMEOUT')));
      response.on('error',reject);
    });
    const home=await inspect('');
    assert.equal(home.status,200);
    assert.match(home.body,/Atom map storage check/);
    const sources=await Promise.allSettled(Object.keys(sourceDigests).map(inspect));
    for(const page of sources){
      assert.equal(page.status,'fulfilled',page.reason?.message);
      assert.equal(page.value.status,200);
      assert.ok(page.value.body.length>0);
    }
    assert.equal((await inspect('unknown')).status,404);
  } finally {
    await new Promise(resolve=>server.close(resolve));
  }
});
