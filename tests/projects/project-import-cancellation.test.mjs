import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {MemoryProjectBackend, ProjectStore} from '../../packages/projects/src/store.ts';
import {NativeIndexedDbProjectBackend} from '../../packages/projects/src/native-indexeddb.ts';

const id='project:restore', text=JSON.stringify({id,revision:1});
const sha=value=>createHash('sha256').update(value).digest('hex');
const services={hash:async value=>sha(value),timestamp:()=> '2026-12-28T00:00:00Z',
  contracts:{validateSourceSnapshot:()=>true,validateInputSnapshot:()=>true}};
const document={source:{documentId:'doc:fixture',revision:1,source:'',hash:sha('')},
  input:{revision:1,inputs:{},hash:sha('{}')},preferences:{},authoredRecords:[],priceOverrides:{},packs:[]};

// Exercise the native adapter's request callbacks with controlled transaction events.
function fixture() {
  const read={}, write={}, staged=[], committed=[];
  const store={keyPath:'id',autoIncrement:false,indexNames:{length:1,contains:name=>name==='revision'},
    index:()=>({keyPath:'revision',unique:false,multiEntry:false})};
  let writes=0;
  const database={version:10,objectStoreNames:{length:1,contains:key=>key==='projects'},
    transaction(name,mode){
      assert.equal(name,'projects');
      if(mode==='readonly')return {objectStore:()=>({...store,get:()=>{
        queueMicrotask(()=>read.ready());
        return read.request={};
      }}),set oncomplete(handler){read.complete=handler;}};
      writes++;
      return write.tx={objectStore:()=>({get:()=>write.request={},put:row=>staged.push(row)}),
        abort(){
          if(write.done)throw new DOMException('Committed','InvalidStateError');
          write.done=true;
          staged.length=0;
          queueMicrotask(()=>write.tx.onabort());
        }};
    }};
  const factory={open(){
    const request={result:database};
    queueMicrotask(()=>request.onsuccess());
    return request;
  }};
  const backend=new NativeIndexedDbProjectBackend('crystal-project-test-restore',factory);
  return {backend,committed,staged,get writes(){return writes;},
    async finishRead(duringRead=()=>{}){
      await new Promise(resolve=>{read.ready=resolve;});
      duringRead();
      read.request.onsuccess();
      read.complete();
      await Promise.resolve();
      await Promise.resolve();
    },
    put(){write.request.onsuccess();},
    commit(beforeNotification=()=>{}){
      assert.ok(!write.done);
      write.done=true;
      committed.push(...staged);
      beforeNotification();
      write.tx.oncomplete();
    }};
}

test('cancelling during the preliminary read opens no write transaction',async()=>{
  const db=fixture(),controller=new AbortController();
  const pending=db.backend.compareAndSwap(id,null,text,controller.signal);
  await db.finishRead(()=>controller.abort());
  assert.equal(db.writes,0);
  await assert.rejects(pending,{code:'CANCELLED'});
});

test('cancelling after put but before transaction completion rolls the new row back',async()=>{
  const db=fixture(),controller=new AbortController();
  const pending=db.backend.compareAndSwap(id,null,text,controller.signal);
  await db.finishRead();
  db.put();
  assert.equal(db.staged.length,1);
  controller.abort();
  assert.equal(db.staged.length,0);
  await assert.rejects(pending,{code:'CANCELLED'});
  assert.deepEqual(db.committed,[]);
});

test('late cancellation preserves an acknowledged import',async()=>{
  const db=fixture(),controller=new AbortController();
  const pending=db.backend.compareAndSwap(id,null,text,controller.signal);
  await db.finishRead();
  db.put();
  db.commit();
  controller.abort();
  assert.equal(await pending,true);
  assert.deepEqual(db.committed,[{id,revision:1,text}]);
});

test('project import keeps the host cancellation signal across the storage boundary',async()=>{
  const source=new ProjectStore(new MemoryProjectBackend(),services);
  await source.create('project:original','History',document);
  const original=await source.export('project:original');
  const db=fixture(),controller=new AbortController();
  const target=new ProjectStore(db.backend,services);
  const pending=target.import(original,id,()=>{},controller.signal);
  await db.finishRead();
  assert.equal(db.writes,1);
  db.put();
  controller.abort();
  assert.equal(db.staged.length,0);
  await assert.rejects(pending,{code:'CANCELLED'});
  assert.deepEqual(db.committed,[]);
  assert.equal(await source.export('project:original'),original);
});

test('abort during the last asynchronous compatibility check never enters storage',async()=>{
  const backend=new MemoryProjectBackend(), store=new ProjectStore(backend,services);
  await store.create('project:original','History',document);
  const original=await store.export('project:original');
  const controller=new AbortController();
  await assert.rejects(store.import(original,id,async()=>{
    await Promise.resolve();
    controller.abort();
  },controller.signal),{code:'CANCELLED'});
  assert.equal(await backend.get(id),undefined);
  assert.equal(await store.export('project:original'),original);
});

test('an acknowledged transaction wins over cancellation before the notification reaches the host',async()=>{
  const db=fixture(),controller=new AbortController();
  const pending=db.backend.compareAndSwap(id,null,text,controller.signal);
  await db.finishRead();
  db.put();
  db.commit(()=>controller.abort());
  assert.equal(await pending,true);
  assert.deepEqual(db.committed,[{id,revision:1,text}]);
});
