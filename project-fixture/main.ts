import * as validators from '../packages/contracts/generated/validators.mjs';
import { DexieProjectBackend } from '../packages/projects/src/dexie.ts';
import { ProjectStore, type ProjectServices } from '../packages/projects/src/store.ts';
import { IndexedDBPackCache } from '../packages/data/src/cache.ts';
import { projectFixture, projectRunFixture } from '../tests/projects/cases.ts';
const services: ProjectServices = { contracts: validators, timestamp: () => '2026-12-01T06:00:00.000Z', hash: async text => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map(x => x.toString(16).padStart(2, '0')).join('') };
const database = 'crystal-project-test-reload';
const probe = {
  async prepare() {
    const backend = new DexieProjectBackend(database), store = new ProjectStore(backend, services), doc = await projectFixture(services);
    await store.create('project:browser', 'Browser persistence', doc);
    const created = await store.finalize('project:browser', 1, await projectRunFixture(services, doc));
    const cache = await IndexedDBPackCache.open(); await cache.clear(); cache.close();
    const portable = await store.export('project:browser'); await backend.close();
    let closedRejected = false; try { await backend.get('project:browser'); } catch { closedRejected = true; }
    return { state: created, portable, closedRejected };
  },
  async reopen() {
    const backend = new DexieProjectBackend(database), store = new ProjectStore(backend, services), state = await store.open('project:browser');
    const competitor = new DexieProjectBackend(database), other = new ProjectStore(competitor, services), doc = state.project.revisions[0].document;
    const results = await Promise.allSettled([store.save('project:browser', 2, doc), other.save('project:browser', 2, { ...doc, preferences: { editor: 'other-session' } })]);
    const after = await store.open('project:browser');
    const portable = await store.export('project:browser');
    await backend.close(); await competitor.close();
    return { state, after, successes: results.filter(x => x.status === 'fulfilled').length, rejected: results.filter(x => x.status === 'rejected').length, portable };
  }
};
declare global { interface Window { projectProbe: typeof probe } }
window.projectProbe = probe;
