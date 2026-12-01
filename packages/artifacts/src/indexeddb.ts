import type { ArtifactBackend } from './store.ts';
/** Dedicated user-artifact database. Never deletes databases or unrelated project/cache stores. */
export class IndexedDbArtifactBackend implements ArtifactBackend {
  readonly durability = 'indexeddb' as const;
  #database: Promise<IDBDatabase>;
  constructor(name = 'crystal-user-artifacts-v1', factory: IDBFactory = indexedDB) {
    this.#database = new Promise((resolve, reject) => {
      let rejected = false;
      const request = factory.open(name, 1);
      request.onupgradeneeded = () => { if (!request.result.objectStoreNames.contains('artifacts')) request.result.createObjectStore('artifacts'); };
      request.onsuccess = () => { const db = request.result; if (rejected) { db.close(); return; } db.onversionchange = () => db.close(); resolve(db); };
      request.onerror = () => { rejected = true; reject(request.error ?? new Error('Artifact storage unavailable')); };
      request.onblocked = () => { rejected = true; reject(new Error('Artifact database upgrade blocked')); };
    });
  }
  async get(key: string): Promise<string | undefined> {
    const db = await this.#database;
    return new Promise((resolve, reject) => {
      const tx = db.transaction('artifacts', 'readonly'), request = tx.objectStore('artifacts').get(key);
      let result: unknown; request.onsuccess = () => { result = request.result; };
      tx.oncomplete = () => { if (result === undefined || typeof result === 'string') resolve(result); else reject(new Error('Stored artifact is not text')); };
      tx.onabort = tx.onerror = () => reject(tx.error ?? new Error('Artifact read failed'));
    });
  }
  async put(records: readonly { key: string; text: string }[]): Promise<void> {
    const db = await this.#database;
    return new Promise((resolve, reject) => {
      const tx = db.transaction('artifacts', 'readwrite'), store = tx.objectStore('artifacts');
      for (const row of records) store.put(row.text, row.key);
      tx.oncomplete = () => resolve(); tx.onabort = tx.onerror = () => reject(tx.error ?? new Error('Artifact write failed'));
    });
  }
  async close(): Promise<void> { (await this.#database).close(); }
}
