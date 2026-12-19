                                                 

                                                                    
const storeName = 'projects', nativeVersion = 10, textLimit = 8 * 1024 * 1024;
const validRevision = (value         )                  => Number.isSafeInteger(value) && Number(value) >= 1;

function envelopeRevision(text         , id        )         {
  if (typeof text !== 'string' || text.length > textLimit || new TextEncoder().encode(text).byteLength > textLimit) {
    throw new TypeError('Stored project text is invalid or exceeds the project limit');
  }
  const value          = JSON.parse(text);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Invalid project envelope');
  const envelope = value                           ;
  if (envelope.id !== id || !validRevision(envelope.revision)) throw new TypeError('Invalid project envelope identity');
  return envelope.revision;
}

function rowFor(value         , id        )                            {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Invalid project storage row');
  const row = value                           ;
  if (Object.keys(row).sort().join(',') !== 'id,revision,text' || row.id !== id || !validRevision(row.revision)
    || typeof row.text !== 'string' || envelopeRevision(row.text, id) !== row.revision) throw new TypeError('Invalid project storage row');
  return { id, revision: row.revision, text: row.text };
}

function checkSchema(db             )       {
  if (db.version !== nativeVersion || db.objectStoreNames.length !== 1 || !db.objectStoreNames.contains(storeName)) {
    throw new Error('Unsupported project database schema');
  }
  const store = db.transaction(storeName, 'readonly').objectStore(storeName);
  if (store.keyPath !== 'id' || store.autoIncrement || store.indexNames.length !== 1 || !store.indexNames.contains('revision')) {
    throw new Error('Unsupported project object store');
  }
  const index = store.index('revision');
  if (index.keyPath !== 'revision' || index.unique || index.multiEntry) throw new Error('Unsupported project revision index');
}

/** Native storage for the existing project row format. No migration or repair is performed. */
export class NativeIndexedDbProjectBackend                           {
           durability = 'indexeddb'         ;
  #opening                       ;
  #db              ;
  #closed = false;
  #name        ;
  #factory            ;

  constructor(name = 'crystal-user-projects-v1', factory             = indexedDB) {
    if (name !== 'crystal-user-projects-v1' && !/^crystal-project-test-[a-z0-9-]{1,80}$/.test(name)) {
      throw new TypeError('Unapproved project database name');
    }
    this.#name = name; this.#factory = factory;
  }

  #open()                       {
    if (this.#closed) return Promise.reject(new Error('Project database is closed'));
    if (!this.#opening) this.#opening = new Promise((resolve, reject) => {
      const request = this.#factory.open(this.#name, nativeVersion);
      let failed = false;
      const fail = (error         ) => { if (!failed) { failed = true; reject(error); } };
      request.onupgradeneeded = event => {
        const tx = request.transaction;
        if (!tx) { fail(new Error('Project database upgrade unavailable')); return; }
        if (failed || this.#closed || event.oldVersion !== 0) { tx.abort(); fail(new Error('Unsupported or closed project database')); return; }
        try { request.result.createObjectStore(storeName, { keyPath: 'id' }).createIndex('revision', 'revision'); }
        catch (error) { tx.abort(); fail(error); }
      };
      request.onblocked = () => fail(new Error('Project database open blocked'));
      request.onerror = () => fail(request.error ?? new Error('Project database open failed'));
      request.onsuccess = () => {
        const db = request.result;
        if (failed || this.#closed) { db.close(); fail(new Error('Project database is closed')); return; }
        try { checkSchema(db); }
        catch (error) { db.close(); fail(error); return; }
        this.#db = db;
        db.onversionchange = () => { this.#closed = true; db.close(); };
        resolve(db);
      };
    });
    return this.#opening;
  }

  async #read(db             , id        )                                     {
    const raw = await new Promise         ((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly'), request = tx.objectStore(storeName).get(id);
      let value         ;
      request.onsuccess = () => { value = request.result; };
      tx.oncomplete = () => resolve(value);
      tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('Project read failed'));
    });
    return rowFor(raw, id);
  }

  async get(id        )                              {
    return (await this.#read(await this.#open(), id))?.text;
  }

  async compareAndSwap(id        , expected               , text        )                   {
    if (expected !== null && !validRevision(expected)) throw new TypeError('Invalid expected project revision');
    const revision = envelopeRevision(text, id);
    if (expected !== null && revision !== expected && revision !== expected + 1) throw new TypeError('Invalid transactional project revision');
    const db = await this.#open();
    // Validate the old envelope outside the write transaction. Recheck its exact row inside CAS.
    const prior = await this.#read(db, id);
    if ((prior?.revision ?? null) !== expected) return false;
    return new Promise         ((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite'), store = tx.objectStore(storeName), request = store.get(id);
      let matched = false, failure         ;
      request.onsuccess = () => {
        const value          = request.result;
        if (prior === undefined) {
          if (value !== undefined) return;
        } else {
          if (!value || typeof value !== 'object' || Array.isArray(value)) { failure = new TypeError('Invalid concurrent project row'); tx.abort(); return; }
          const row = value                           ;
          if (Object.keys(row).sort().join(',') !== 'id,revision,text') { failure = new TypeError('Invalid concurrent project row'); tx.abort(); return; }
          if (row.id !== id || row.revision !== prior.revision || row.text !== prior.text) return;
        }
        if (expected !== null && revision === expected) { matched = prior?.text === text; return; }
        try { store.put({ id, revision, text }); matched = true; }
        catch (error) { failure = error; tx.abort(); }
      };
      tx.oncomplete = () => resolve(matched);
      tx.onerror = tx.onabort = () => reject(failure ?? tx.error ?? new Error('Project transaction failed'));
    });
  }

  async close()                { this.#closed = true; this.#db?.close(); }
}
