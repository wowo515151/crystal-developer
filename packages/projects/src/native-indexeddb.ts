import type { ProjectBackend } from './store.ts';

type StoredProject = { id: string; revision: number; text: string };
const storeName = 'projects', nativeVersion = 10, textLimit = 8 * 1024 * 1024;
const validRevision = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) >= 1;

function envelopeRevision(text: unknown, id: string): number {
  if (typeof text !== 'string' || text.length > textLimit || new TextEncoder().encode(text).byteLength > textLimit) {
    throw new TypeError('Stored project text is invalid or exceeds the project limit');
  }
  const value: unknown = JSON.parse(text);
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Invalid project envelope');
  const envelope = value as Record<string, unknown>;
  if (envelope.id !== id || !validRevision(envelope.revision)) throw new TypeError('Invalid project envelope identity');
  return envelope.revision;
}

function rowFor(value: unknown, id: string): StoredProject | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Invalid project storage row');
  const row = value as Record<string, unknown>;
  if (Object.keys(row).sort().join(',') !== 'id,revision,text' || row.id !== id || !validRevision(row.revision)
    || typeof row.text !== 'string' || envelopeRevision(row.text, id) !== row.revision) throw new TypeError('Invalid project storage row');
  return { id, revision: row.revision, text: row.text };
}

function checkSchema(db: IDBDatabase): void {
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
export class NativeIndexedDbProjectBackend implements ProjectBackend {
  readonly durability = 'indexeddb' as const;
  #opening?: Promise<IDBDatabase>;
  #db?: IDBDatabase;
  #closed = false;
  #name: string;
  #factory: IDBFactory;

  constructor(name = 'crystal-user-projects-v1', factory: IDBFactory = indexedDB) {
    if (name !== 'crystal-user-projects-v1' && !/^crystal-project-test-[a-z0-9-]{1,80}$/.test(name)) {
      throw new TypeError('Unapproved project database name');
    }
    this.#name = name; this.#factory = factory;
  }

  #open(): Promise<IDBDatabase> {
    if (this.#closed) return Promise.reject(new Error('Project database is closed'));
    if (!this.#opening) this.#opening = new Promise((resolve, reject) => {
      const request = this.#factory.open(this.#name, nativeVersion);
      let failed = false;
      const fail = (error: unknown) => { if (!failed) { failed = true; reject(error); } };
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

  async #read(db: IDBDatabase, id: string): Promise<StoredProject | undefined> {
    const raw = await new Promise<unknown>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly'), request = tx.objectStore(storeName).get(id);
      let value: unknown;
      request.onsuccess = () => { value = request.result; };
      tx.oncomplete = () => resolve(value);
      tx.onerror = tx.onabort = () => reject(tx.error ?? new Error('Project read failed'));
    });
    return rowFor(raw, id);
  }

  async get(id: string): Promise<string | undefined> {
    return (await this.#read(await this.#open(), id))?.text;
  }

  async compareAndSwap(id: string, expected: number | null, text: string, signal?: AbortSignal): Promise<boolean> {
    const cancelled = () => Object.assign(new Error('Project import cancelled.'), { code: 'CANCELLED' });
    if (signal?.aborted) throw cancelled();
    if (expected !== null && !validRevision(expected)) throw new TypeError('Invalid expected project revision');
    const revision = envelopeRevision(text, id);
    if (expected !== null && revision !== expected && revision !== expected + 1) throw new TypeError('Invalid transactional project revision');
    const db = await this.#open();
    if (signal?.aborted) throw cancelled();
    // Validate the old envelope outside the write transaction. Recheck its exact row inside CAS.
    const prior = await this.#read(db, id);
    if (signal?.aborted) throw cancelled();
    if ((prior?.revision ?? null) !== expected) return false;
    return new Promise<boolean>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite'), store = tx.objectStore(storeName), request = store.get(id);
      let matched = false, failure: unknown;
      const stop = () => {
        try { tx.abort(); failure = cancelled(); }
        catch { /* The transaction already finished. Its completion event owns the result. */ }
      };
      const detach = () => signal?.removeEventListener('abort', stop);
      request.onsuccess = () => {
        const value: unknown = request.result;
        if (prior === undefined) {
          if (value !== undefined) return;
        } else {
          if (!value || typeof value !== 'object' || Array.isArray(value)) { failure = new TypeError('Invalid concurrent project row'); tx.abort(); return; }
          const row = value as Record<string, unknown>;
          if (Object.keys(row).sort().join(',') !== 'id,revision,text') { failure = new TypeError('Invalid concurrent project row'); tx.abort(); return; }
          if (row.id !== id || row.revision !== prior.revision || row.text !== prior.text) return;
        }
        if (expected !== null && revision === expected) { matched = prior?.text === text; return; }
        try { store.put({ id, revision, text }); matched = true; }
        catch (error) { failure = error; tx.abort(); }
      };
      tx.oncomplete = () => { detach(); resolve(matched); };
      // A request error can bubble before the transaction exposes its abort error.
      tx.onerror = event => { failure ??= (event.target as IDBRequest | null)?.error ?? tx.error; };
      tx.onabort = () => { detach(); reject(failure ?? tx.error ?? new Error('Project transaction failed')); };
      signal?.addEventListener('abort', stop, { once: true });
      if (signal?.aborted) stop();
    });
  }

  async close(): Promise<void> { this.#closed = true; this.#db?.close(); }
}
