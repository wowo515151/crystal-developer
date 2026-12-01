import Dexie, { type Table } from 'dexie';
import type { ProjectBackend, ProjectEnvelope } from './store.ts';

interface StoredProject { id: string; revision: number; text: string }
/** Separate from both the catalogue cache and artifact database. No cloud addon. */
export class DexieProjectBackend implements ProjectBackend {
  readonly durability = 'indexeddb' as const;
  #database: Dexie; #table: Table<StoredProject, string>; #closed = false;
  constructor(name = 'crystal-user-projects-v1') {
    if (name !== 'crystal-user-projects-v1' && !/^crystal-project-test-[a-z0-9-]{1,80}$/.test(name)) throw new TypeError('Unapproved project database name');
    this.#database = new Dexie(name, { autoOpen: true });
    this.#database.version(1).stores({ projects: '&id,revision' });
    this.#table = this.#database.table<StoredProject, string>('projects');
  }
  async get(id: string): Promise<string | undefined> {
    if (this.#closed) throw new Error('Project database is closed');
    return (await this.#table.get(id))?.text;
  }
  async compareAndSwap(id: string, expected: number | null, text: string): Promise<boolean> {
    if (this.#closed) throw new Error('Project database is closed');
    const next = JSON.parse(text) as ProjectEnvelope;
    if (next.id !== id || !Number.isSafeInteger(next.revision) || next.revision < 1 || (expected !== null && next.revision !== expected + 1 && next.revision !== expected)) throw new TypeError('Invalid transactional project revision');
    // Hashing/validation finish before this transaction; no unrelated async APIs inside it.
    return this.#database.transaction('rw', this.#table, async () => {
      const old = await this.#table.get(id);
      if ((old?.revision ?? null) !== expected) return false;
      // A no-op confirmation must compare the exact stored envelope inside the
      // transaction. An unchanged revision never authorizes changed data.
      if (expected !== null && next.revision === expected) return old?.text === text;
      await this.#table.put({ id, revision: next.revision, text }); return true;
    });
  }
  async close(): Promise<void> { this.#closed = true; this.#database.close(); }
}
