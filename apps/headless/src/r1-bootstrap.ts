import Fraction from 'fraction.js';
import Decimal from 'decimal.js';
import * as validators from '../../../packages/contracts/generated/validators.mjs';
import elements from '../../../packages/contracts/schemas/v1/Element.schema.json';
import published from '../../../packages/data/published-packs.json';
import type { InputSnapshot, JsonRecord } from '../../../packages/contracts/generated/dtos.js';
import { CatalogueRegistry, catalogueSnapshot, type CatalogueAlias } from '../../../packages/data/src/catalogue.ts';
import { fetchPackResource, type PackPointer } from '../../../packages/data/src/pack.ts';
import { IndexedDBPackCache } from '../../../packages/data/src/cache.ts';
import { RationalArithmetic } from '../../../packages/core/src/rational.ts';
import { FinancialArithmetic } from '../../../packages/economics/src/decimal.ts';
import { EconomicsEngine } from '../../../packages/economics/src/evaluate.ts';
import type { PinnedPack } from '../../../packages/projects/src/store.ts';
import type { R1NativeServices } from './r1-native.ts';
import type { ReplayIdentityInventory } from './project-research-package.ts';
import { captureReviewedSyntheticPack, type SyntheticPackCapture } from './native-synthetic-pack-capture.ts';

export const approvedR1InputSchema = Object.freeze({
  $id: 'inputs:r1-cost-scenarios', type: 'object', additionalProperties: false,
  required: ['costScenarios'], properties: { costScenarios: { type: 'object', minProperties: 1, maxProperties: 16,
    propertyNames: { type: 'string', minLength: 1, maxLength: 128 },
    additionalProperties: { type: 'object', maxProperties: 128 } } },
});
async function hashBytes(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new Uint8Array(bytes).buffer);
  return [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, '0')).join('');
}
const hashText = (text: string) => hashBytes(new TextEncoder().encode(text));
export interface BrowserR1Environment {
  readonly services: R1NativeServices; readonly input: InputSnapshot; readonly packs: PinnedPack[];
  readonly replayIdentityInventory: ReplayIdentityInventory;
  captureSyntheticPack(packs: readonly PinnedPack[], signal?: AbortSignal, readArchive?: () => Promise<string>): Promise<SyntheticPackCapture>;
  readonly warnings: readonly string[]; clearCatalogueCache(): Promise<void>; close(): void;
}
/** Called by native UI/session setup. Guest code never receives the environment or URLs. */
export async function createBrowserR1Environment(baseURL: string, signal: AbortSignal, nativeOptions: { allowLoopbackTestOrigin?: boolean } = {}): Promise<BrowserR1Environment> {
  const site = new URL(baseURL);
  const loopback = nativeOptions.allowLoopbackTestOrigin === true && site.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(site.hostname);
  if ((!loopback && site.protocol !== 'https:') || site.origin !== location.origin || site.pathname !== '/crystal-developer/' || site.search || site.hash || site.username || site.password) throw new Error('Approved same-origin HTTPS workbench base required');
  if (published.schema !== 1 || published.sourceRepository !== 'wowo515151/crystal-developer' || published.packs.length !== 2) throw new Error('Pack configuration is not a reviewed publication index');
  const approved: Partial<Record<CatalogueAlias, PackPointer>> = {};
  for (const pack of published.packs) {
    const alias = pack.content === 'synthetic' ? 'tutorial-solid-state@1' : pack.content === 'real' ? 'jarvis-curated@1' : undefined;
    if (!alias || approved[alias]) throw new Error('Pack configuration contains duplicate or unknown content');
    approved[alias] = { id: pack.id, version: pack.version, manifestPath: pack.manifestPath,
      manifestSHA256: pack.manifestSHA256, baseURL: new URL('data-packs/' + pack.basePath, site).href };
  }
  const checkedElements = elements.enum.map(symbol => {
    if (!validators.validateElement(symbol)) throw new Error('Bundled element table differs from its generated contract');
    return symbol;
  });
  const contracts = { ...validators, elements: Object.freeze(checkedElements) };
  const createRational = () => new RationalArithmetic(Fraction);
  const createMoney = () => new FinancialArithmetic(Decimal);
  const createEconomics = () => new EconomicsEngine(Decimal, Fraction, contracts);
  const warnings: string[] = [];
  let cache: IndexedDBPackCache | undefined;
  try { cache = await IndexedDBPackCache.open(); }
  catch { warnings.push('Catalogue cache is unavailable. Verified source fetches remain usable.'); }
  const now = () => performance.now();
  const yieldControl = () => new Promise<void>(resolve => setTimeout(resolve, 0));
  const catalogues = new CatalogueRegistry(site.origin, approved, { fetch: fetchPackResource, sha256: hashBytes,
    ...(cache ? { cache } : {}), hashText, now, yieldControl, createArithmetic: createRational, createMoney,
    referenceAudit: { Decimal, createEconomics } }, contracts, { allowLoopbackTestOrigin: loopback });
  try {
    const tutorial = await catalogues.open('tutorial-solid-state@1', { signal });
    const studies = tutorial.studies();
    if (!studies.length) throw new Error('Verified tutorial studies are unavailable');
    const snapshot = catalogueSnapshot(tutorial);
    if (snapshot.coverage.state !== 'complete-needed-kinds') throw new Error('Tutorial input snapshot requires complete verified study coverage');
    // This inventory is built from the opened, source-pinned catalogue instance and its verified manifest identity.
    // R1 has no qualified model or verified runtime-body hash, so neither is inventoried.
    const replayIdentityInventory: ReplayIdentityInventory = Object.freeze({ state: 'available', identities: Object.freeze([
      Object.freeze({ kind: 'data' as const, id: snapshot.manifest.id, version: snapshot.manifest.version, sha256: snapshot.coverage.manifestSHA256 })
    ]) });
    // The catalogue validator independently requires the same scenario across all studies.
    const inputs = JSON.parse(JSON.stringify({ costScenarios: { baseline: studies[0].costScenario } })) as JsonRecord;
    const input: InputSnapshot = { revision: 1, schemaId: approvedR1InputSchema.$id, schemaVersion: '1.0.0',
      schemaHash: await hashText(JSON.stringify(approvedR1InputSchema)), inputs, hash: await hashText(JSON.stringify(inputs)) };
    if (!validators.validateInputSnapshot(input)) throw new Error('Native R1 input snapshot failed its generated contract');
    const packs = published.packs.map(pack => ({ id: pack.id, version: pack.version, manifestSHA256: pack.manifestSHA256 }));
    const services: R1NativeServices = Object.freeze({ catalogues, contracts, Decimal, createRational, createMoney,
      createEconomics, now, yieldControl, hashText });
    return { services, input, packs, replayIdentityInventory, warnings: Object.freeze(warnings),
      captureSyntheticPack: (pins, captureSignal, readArchive) => captureReviewedSyntheticPack(
        approved['tutorial-solid-state@1'], site.href, loopback, pins, hashText, captureSignal, undefined, readArchive),
      async clearCatalogueCache() { if (cache) await cache.clear(); }, close() { cache?.close(); } };
  } catch (error) { cache?.close(); throw error; }
}
