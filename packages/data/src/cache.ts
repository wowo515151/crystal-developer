import { PackError, packBounds, type PackCache } from './pack.ts';

/** Disposable science cache. Project/source/history databases are never opened here. */
export class IndexedDBPackCache implements PackCache {
  static readonly databaseName = 'crystal-catalogue-cache-v1';
  #database: IDBDatabase;
  #closed = false;
  private constructor(database: IDBDatabase) { this.#database = database; database.onversionchange = () => this.close(); }
  static async open(factory: IDBFactory = indexedDB): Promise<IndexedDBPackCache> {
    return new Promise((resolve, reject) => {
      let failed = false;
      const request = factory.open(IndexedDBPackCache.databaseName, 1);
      request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains('resources')) request.result.createObjectStore('resources'); };
      request.onerror = () => { failed = true; reject(new PackError('COVERAGE_UNAVAILABLE', 'Catalogue cache database unavailable')); };
      request.onblocked = () => { failed = true; reject(new PackError('COVERAGE_UNAVAILABLE', 'Catalogue cache upgrade blocked')); };
      request.onsuccess = () => { if (failed) request.result.close(); else resolve(new IndexedDBPackCache(request.result)); };
    });
  }
  #key(key: string): void {
    if (this.#closed) throw new PackError('COVERAGE_UNAVAILABLE', 'Catalogue cache is closed');
    if (!/^crystal-pack:v1:(?:manifest:[a-f0-9]{64}|shard:[a-f0-9]{64}:[a-f0-9]{64})$/.test(key)) throw new PackError('DATA_CORRUPT', 'Invalid catalogue cache key');
  }
  async get(key: string): Promise<Uint8Array | undefined> {
    this.#key(key);
    return new Promise((resolve, reject) => {
      const transaction = this.#database.transaction('resources', 'readonly'), request = transaction.objectStore('resources').get(key);
      transaction.onabort = () => reject(new PackError('COVERAGE_UNAVAILABLE', 'Catalogue cache read aborted'));
      transaction.onerror = () => reject(new PackError('COVERAGE_UNAVAILABLE', 'Catalogue cache read failed'));
      transaction.oncomplete = () => {
        const value: unknown = request.result;
        if (value === undefined) resolve(undefined);
        else if (!(value instanceof Uint8Array) || value.byteLength > packBounds.shardBytes) reject(new PackError('DATA_CORRUPT', 'Invalid cached catalogue bytes'));
        else resolve(value.slice());
      };
    });
  }
  async put(key: string, bytes: Uint8Array): Promise<void> {
    this.#key(key); if (!(bytes instanceof Uint8Array) || bytes.byteLength > packBounds.shardBytes) throw new PackError('RESOURCE_LIMIT', 'Catalogue cache byte bound');
    const copy = bytes.slice();
    return new Promise((resolve, reject) => {
      const transaction = this.#database.transaction('resources', 'readwrite'); transaction.objectStore('resources').put(copy, key);
      transaction.oncomplete = () => resolve(); transaction.onabort = transaction.onerror = () => reject(new PackError('COVERAGE_UNAVAILABLE', 'Catalogue cache write failed or quota exceeded'));
    });
  }
  async remove(key: string): Promise<void> { this.#key(key); return this.#remove(key); }
  async clear(): Promise<void> { if (this.#closed) throw new PackError('COVERAGE_UNAVAILABLE', 'Catalogue cache is closed'); return this.#remove(); }
  async #remove(key?: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const transaction = this.#database.transaction('resources', 'readwrite'), store = transaction.objectStore('resources');
      if (key === undefined) store.clear(); else store.delete(key);
      transaction.oncomplete = () => resolve(); transaction.onabort = transaction.onerror = () => reject(new PackError('COVERAGE_UNAVAILABLE', 'Catalogue cache eviction failed'));
    });
  }
  close(): void { if (!this.#closed) { this.#closed = true; this.#database.close(); } }
}
