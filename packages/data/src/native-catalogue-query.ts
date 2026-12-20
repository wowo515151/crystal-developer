import { inspectJson } from '../../contracts/src/json.ts';
import { ownedCatalogueContracts } from '../../projects/src/owned-project-contracts.ts';
import { sha256Text } from '../../chains/src/sha256.ts';
import { CatalogueError, CatalogueRegistry, catalogueSnapshot, immutableData, type CatalogueAlias } from './catalogue.ts';
import { validateNativeMaterialRow } from './native-material-row.ts';
import { searchMaterials, type MaterialSearchRequest, type QueryServices } from './query.ts';

export interface NativeCatalogueQueryRequest {
  readonly alias: CatalogueAlias;
  readonly query: MaterialSearchRequest;
}

const fail = (code: CatalogueError['code']): never => { throw new CatalogueError(code, 'Native catalogue query unavailable'); };
const services: QueryServices = Object.freeze({
  ...ownedCatalogueContracts, validateMaterialRow: validateNativeMaterialRow, hashText: sha256Text,
  now: () => performance.now(), yieldControl: () => new Promise<void>(resolve => setTimeout(resolve, 0))
});

/** Native host setup only. The registry is never part of a query or serialized request. */
export function createNativeCatalogueQueryClient(registry: CatalogueRegistry) {
  if (!(registry instanceof CatalogueRegistry)) fail('VALIDATION_FAILED');
  return Object.freeze({
    async query(input: NativeCatalogueQueryRequest, signal?: AbortSignal) {
      inspectJson(input, { maxBytes: 18432, maxNodes: 2200, maxDepth: 14, maxArrayLength: 128 });
      if (!input || typeof input !== 'object' || Array.isArray(input) ||
          Object.keys(input).sort().join(',') !== 'alias,query' ||
          !['tutorial-solid-state@1', 'jarvis-curated@1'].includes(input.alias)) fail('VALIDATION_FAILED');
      const request = immutableData(JSON.parse(JSON.stringify(input)) as NativeCatalogueQueryRequest);
      if (signal?.aborted) fail('CANCELLED');
      const catalogue = await registry.open(request.alias, { signal });
      if (signal?.aborted) fail('CANCELLED');
      const snapshot = catalogueSnapshot(catalogue);
      const result = await searchMaterials(catalogue, request.query, services, { signal });
      return immutableData({ catalogue: { id: snapshot.manifest.id, version: snapshot.manifest.version,
        manifestSHA256: snapshot.coverage.manifestSHA256, hash: snapshot.hash }, result });
    }
  });
}
