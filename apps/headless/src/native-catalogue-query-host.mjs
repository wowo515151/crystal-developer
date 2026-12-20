import { readFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { CatalogueRegistry } from '../../../packages/data/src/catalogue.ts';
import { createNativeCatalogueQueryClient } from '../../../packages/data/src/native-catalogue-query.ts';
import { ownedCatalogueContracts } from '../../../packages/projects/src/owned-project-contracts.ts';
import { RationalArithmetic } from '../../../packages/core/src/rational.ts';
import { FinancialArithmetic } from '../../../packages/economics/src/decimal.ts';
import { sha256Text } from '../../../packages/chains/src/sha256.ts';

// This opt-in host installs only the existing, explicitly synthetic tutorial pack.
// The URL is a local resource key. No network request is made.
const version = 'v1-1220224a2421b2b5497d5d02812d8cdd4f235893a213514749d78d51ecff180b';
const directory = 'packs/synthetic_' + version + '/';
const baseURL = 'https://native-catalogue.invalid/crystal-developer/data-packs/' + directory;
const root = new URL('../../web/public/data-packs/' + directory, import.meta.url);
const resources = new Set(['manifest.json',
  'compositions/compositions_000_f4a74373245bd203.json',
  'phases/phases_000_861b9e520594ce7e.json',
  'recipes/recipes_000_d0f97ed00bcc432b.json',
  'index/index_000_9d71c3fb6917668b.json',
  'specimens/specimens_000_d1c9dcd210b0c627.json',
  'properties/properties_000_a9a742ea46cdcf55.json']);
const pointer = Object.freeze({ id: 'crystal:synthetic:curated-v1', version,
  manifestPath: 'manifest.json', manifestSHA256: '64dc0a10df82b2471a6eb12a56d08e7b1e8dca402094294ae7ed312d5dc1d1ec', baseURL });
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const registry = new CatalogueRegistry('https://native-catalogue.invalid', { 'tutorial-solid-state@1': pointer }, {
  async fetch(url, maxBytes, signal) {
    if (signal?.aborted) throw Object.assign(Error(), { code: 'CANCELLED' });
    const relative = url.startsWith(baseURL) ? url.slice(baseURL.length) : '';
    if (!resources.has(relative)) return { status: 404, url, bytes: new Uint8Array() };
    const file = new URL(relative, root), info = await stat(file);
    if (!info.isFile() || info.size > maxBytes) throw Error('Resource exceeds profile');
    const bytes = await readFile(file, { signal });
    return { status: 200, url, bytes };
  },
  sha256: async bytes => hash(bytes), hashText: sha256Text, now: () => performance.now(),
  yieldControl: () => new Promise(resolve => setTimeout(resolve, 0)),
  createArithmetic: () => new RationalArithmetic(), createMoney: () => new FinancialArithmetic()
}, ownedCatalogueContracts);
const client = createNativeCatalogueQueryClient(registry);
export const queryNativeCatalogue = (request, signal) => client.query(request, signal);
