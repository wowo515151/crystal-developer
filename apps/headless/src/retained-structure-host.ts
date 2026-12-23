import { inspectVerifiedRetainedStructure } from '../../../packages/data/src/retained-structure.ts';
import { readFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { CatalogueRegistry, catalogueSnapshot, type NativeCatalogue } from '../../../packages/data/src/catalogue.ts';
import { ownedCatalogueContracts } from '../../../packages/projects/src/owned-project-contracts.ts';
import { RationalArithmetic } from '../../../packages/core/src/rational.ts';
import { FinancialArithmetic } from '../../../packages/economics/src/decimal.ts';
import { EconomicsEngine } from '../../../packages/economics/src/evaluate.ts';
import { sha256Text } from '../../../packages/chains/src/sha256.ts';

const version = 'v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955';
const manifestSHA256 = '1a347d14de82845259eda5091a8dca05232888c6291fa7b070728703a40b79f3';
const directory = 'packs/real_' + version + '/';
const baseURL = 'https://native-catalogue.invalid/crystal-developer/data-packs/' + directory;
const root = new URL('../../web/public/data-packs/' + directory, import.meta.url);
const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const fail = (code: string): never => { throw Object.assign(Error('Retained structure unavailable'), { code }); };
const active = (signal?: AbortSignal) => { if (signal?.aborted) fail('CANCELLED'); };
let retained: NativeCatalogue | undefined;

// The pinned manifest defines the complete fixed local resource set. PackLoader
// independently verifies every resource's length, hash, schema and source links.
export async function openRetainedCatalogue(signal?: AbortSignal) {
  active(signal);
  if (retained) return retained;
  const bytes = await readFile(new URL('manifest.json', root), { signal });
  if (bytes.length > 262144 || sha(bytes) !== manifestSHA256) fail('DATA_CORRUPT');
  const manifest = JSON.parse(bytes.toString('utf8')) as { shards: { path: string }[] };
  const resources = new Set(['manifest.json', ...manifest.shards.map(shard => shard.path)]);
  const registry = new CatalogueRegistry('https://native-catalogue.invalid', {
    'jarvis-curated@1': { id: 'crystal:real:curated-v1', version, manifestPath: 'manifest.json', manifestSHA256, baseURL }
  }, {
    async fetch(url, maxBytes, abort) {
      active(abort);
      const path = url.startsWith(baseURL) ? url.slice(baseURL.length) : '';
      if (!resources.has(path) || !/^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-]+\.json$/.test(path))
        return { status: 404, url, bytes: new Uint8Array() };
      const file = new URL(path, root), info = await stat(file);
      if (!info.isFile() || info.size > maxBytes) fail('RESOURCE_LIMIT');
      return { status: 200, url, bytes: await readFile(file, { signal: abort }) };
    },
    sha256: async bytes => sha(bytes), hashText: sha256Text, now: () => performance.now(),
    yieldControl: () => new Promise<void>(resolve => setTimeout(resolve, 0)),
    createArithmetic: () => new RationalArithmetic(), createMoney: () => new FinancialArithmetic(),
    referenceAudit: { createEconomics: () => new EconomicsEngine(ownedCatalogueContracts) }
  }, ownedCatalogueContracts);
  const catalogue = await registry.open('jarvis-curated@1', { signal });
  active(signal);
  if (catalogueSnapshot(catalogue).coverage.state !== 'complete-needed-kinds') fail('COVERAGE_UNAVAILABLE');
  retained = catalogue;
  return retained;
}

/** Fixed read-only source geometry inspection. */
export async function inspectRetainedStructure(request: unknown, signal?: AbortSignal) {
  return inspectVerifiedRetainedStructure(await openRetainedCatalogue(signal), request, signal);
}
