import assert from 'node:assert/strict';
import test from 'node:test';
import { saveStorageControl, reopenStorageControl } from './molecular-map-storage-browser.mjs';

// Transaction event driver, not a storage implementation. Every application
// read, validation, put and CAS decision uses the native IndexedDB adapter.
function transactions(){
  const rows=new Map(), opened=[], closed=[];
  const names=key=>({length:1,contains:value=>key===value});
  let abortWrite=0, writes=0;
  const factory={
    open(name,version){
      assert.match(name,/^crystal-project-test-map-[a-f0-9-]{36}$/);
      opened.push(name);
      if(!rows.has(name)) rows.set(name,new Map());
      const data=rows.get(name);
      let live=true;
      const database={version,objectStoreNames:names('projects'),
        close(){assert.ok(live);live=false;closed.push(name);},
        transaction(table,mode){
          assert.ok(live);
          assert.equal(table,'projects');
          let pending,stopped=false;
          const tx={
            abort(){ stopped=true; },
            objectStore:()=>({keyPath:'id',autoIncrement:false,indexNames:names('revision'),
              index:key=>({keyPath:key,unique:false,multiEntry:false}),
              get(id){
                const request={};
                queueMicrotask(()=>{
                  request.result=structuredClone(data.get(id));
                  request.onsuccess();
                  if(pending && ++writes===abortWrite)stopped=true;
                  if(stopped)tx.onabort();
                  else {
                    if(pending)data.set(id,pending);
                    tx.oncomplete();
                  }
                });
                return request;
              },
              put(row){
                assert.equal(mode,'readwrite');
                assert.equal(row.revision,(data.get(row.id)?.revision??0)+1);
                pending=structuredClone(row);
              }
            })
          };
          return tx;
        }
      };
      const request={result:database};
      queueMicrotask(()=>request.onsuccess());
      return request;
    }
  };
  return {rows,opened,closed,factory,failAt:n=>{abortWrite=n;}};
}

test('native adapter opens the same synthetic row twice and rechecks the separately held receipt',async()=>{
  const host=transactions();
  const saved=await saveStorageControl(host.factory);
  const {name,pins}=JSON.parse(saved);
  assert.deepEqual(host.opened,[name]);
  assert.deepEqual(host.closed,[name]);
  assert.deepEqual(Object.keys(pins).sort(),['projectId','recordSHA256','reviewSHA256','revision']);
  const stored=host.rows.get(name).get(pins.projectId);
  assert.equal(stored.revision,2);
  assert.doesNotMatch(stored.text,/fixture-left|fixture-right|atomLabels|coordinates/);
  const outcome=await reopenStorageControl(host.factory,saved);
  assert.deepEqual(outcome,{revision:2,durability:'indexeddb',checkedAtoms:2,staleRejected:true,
    archiveVerified:true,executed:false});
  assert.deepEqual(host.opened,[name,name]);
  assert.deepEqual(host.closed,host.opened);
  assert.equal(host.rows.get(name).get(pins.projectId).text,stored.text);
  const stale=JSON.stringify({name,pins:{...pins,recordSHA256:'0'.repeat(64)}});
  await assert.rejects(reopenStorageControl(host.factory,stale),{code:'STALE_ATOM_MAP_REVIEW'});
  assert.deepEqual(host.closed,host.opened);
  assert.equal(host.rows.get(name).get(pins.projectId).text,stored.text);
});

test('adapter abort and blocked opening cannot report a committed proposal or enter a user database',async()=>{
  const host=transactions();
  host.failAt(2);
  await assert.rejects(saveStorageControl(host.factory),/WRITE_NOT_CONFIRMED/);
  assert.deepEqual(host.closed,host.opened);
  const [row]=host.rows.get(host.opened[0]).values();
  assert.equal(row.revision,1);
  assert.equal(JSON.parse(row.text).revisions[0].document.authoredRecords.length,0);
  let accesses=0;
  const blocked={open(){
    accesses++;
    const request={};
    queueMicrotask(()=>request.onblocked());
    return request;
  }};
  await assert.rejects(saveStorageControl(blocked),{code:'STORAGE_UNAVAILABLE'});
  assert.equal(accesses,1);
  await assert.rejects(reopenStorageControl(blocked,JSON.stringify({name:'crystal-user-projects-v1',pins:{}})),
    /DATABASE_NAME/);
  assert.equal(accesses,1);
});
