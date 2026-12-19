import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CatalogueRegistry } from '../../packages/data/src/catalogue.ts';
import { ownedCatalogueContracts } from '../../packages/projects/src/owned-project-contracts.ts';
import { RationalArithmetic } from '../../packages/core/src/rational.ts';
import { FinancialArithmetic } from '../../packages/economics/src/decimal.ts';
import { EconomicsEngine } from '../../packages/economics/src/evaluate.ts';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
export const ceramicPack = { id: 'crystal:real:curated-v1', version: 'v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955',
  manifestSHA256: '1a347d14de82845259eda5091a8dca05232888c6291fa7b070728703a40b79f3' };
export async function createCeramicRegistry() {
  const manifest = JSON.parse(await readFile(resolve(root, 'scripts/owned-workbench-manifest.json'), 'utf8'));
  const assets = new Map(manifest.assets.map(asset => ['/crystal-developer/data-packs/' + asset.path.slice('apps/web/public/data-packs/'.length), asset]));
  const origin = 'https://crystal.invalid', baseURL = origin + '/crystal-developer/data-packs/packs/real_' + ceramicPack.version + '/';
  const registry = new CatalogueRegistry(origin, { 'jarvis-curated@1': { ...ceramicPack, baseURL, manifestPath: 'manifest.json' } }, {
    async fetch(url, maxBytes, signal) {
      assert.ok(!signal?.aborted && url.startsWith(baseURL));
      const parsed = new URL(url), asset = assets.get(parsed.pathname);
      assert.ok(parsed.origin === origin && !parsed.search && !parsed.hash && asset);
      const bytes = await readFile(resolve(root, asset.path));
      assert.ok(bytes.length <= maxBytes); assert.equal(digest(bytes), asset.sha256);
      return { status: 200, url, bytes: new Uint8Array(bytes) };
    }, sha256: async bytes => digest(bytes), hashText: async text => digest(Buffer.from(text, 'utf8')), now: () => performance.now(),
    yieldControl: () => new Promise(resolve => setTimeout(resolve, 0)),
    createArithmetic: () => new RationalArithmetic(), createMoney: () => new FinancialArithmetic(),
    referenceAudit: { createEconomics: () => new EconomicsEngine(ownedCatalogueContracts) },
  }, ownedCatalogueContracts);
  return registry;
}
export async function openCeramicCatalogue() {
  return (await createCeramicRegistry()).open('jarvis-curated@1', { budget: { maxRecords: 5000, maxShards: 64, maxBytes: 16 * 1024 * 1024, maxMilliseconds: 30000 } });
}
