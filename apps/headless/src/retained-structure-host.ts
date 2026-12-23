import { readFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { CatalogueRegistry, catalogueSnapshot, immutableData, type NativeCatalogue } from '../../../packages/data/src/catalogue.ts';
import { canonicalPackJson } from '../../../packages/data/src/pack.ts';
import { bindSharedMaterialStudy } from '../../../packages/data/src/shared-material-study.ts';
import { inspectJson } from '../../../packages/contracts/src/json.ts';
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
async function open(signal?: AbortSignal) {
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

/** Fixed, read-only source geometry inspection. No caller registry or source URL. */
export async function inspectRetainedStructure(request: unknown, signal?: AbortSignal) {
  inspectJson(request, { maxBytes: 2048, maxDepth: 3, maxNodes: 8 });
  if (!request || typeof request !== 'object' || Array.isArray(request)) fail('VALIDATION_FAILED');
  const input = request as Record<string, unknown>;
  if (input.operation === 'list' ? Object.keys(input).join(',') !== 'operation'
    : input.operation !== 'inspect' || Object.keys(input).sort().join(',') !== 'operation,structureId'
      || typeof input.structureId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(input.structureId)) fail('VALIDATION_FAILED');
  const catalogue = await open(signal), snapshot = catalogueSnapshot(catalogue);
  const pack = { id: snapshot.manifest.id, version: snapshot.manifest.version,
    manifestSHA256: snapshot.coverage.manifestSHA256, catalogueHash: snapshot.hash };
  if (input.operation === 'list') {
    const structures = [...snapshot.tables.structures.values()].map(structure => ({
      structureId: structure.id, phaseId: structure.phaseId,
      compositionId: catalogue.get('phases', structure.phaseId).compositionId
    })).sort((a, b) => a.structureId.localeCompare(b.structureId, 'en'));
    active(signal);
    return immutableData({ pack, structures, scope: 'named-finite-pack' });
  }
  const structure = catalogue.get('structures', input.structureId as string);
  const core = bindSharedMaterialStudy(snapshot, { phaseId: structure.phaseId, structureId: structure.id });
  const structureSHA256 = await sha256Text(canonicalPackJson(structure));
  const sourceIds = new Set(structure.provenance.sources.map(source => source.id));
  const sources = snapshot.manifest.sources.filter(source => sourceIds.has(source.id));
  active(signal);
  return immutableData({ pack, material: core.material, structure, structureSHA256, sources,
    scope: 'source-geometry-only', measuredPropertyInheritance: false,
    relaxationConditions: 'unverified' });
}
