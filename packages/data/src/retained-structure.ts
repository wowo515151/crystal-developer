import { inspectJson } from '../../contracts/src/json.ts';
import { sha256Text } from '../../chains/src/sha256.ts';
import { CatalogueError, catalogueSnapshot, immutableData, type NativeCatalogue } from './catalogue.ts';
import { canonicalPackJson } from './pack.ts';
import { bindSharedMaterialStudy } from './shared-material-study.ts';

const manifestSHA256 = '1a347d14de82845259eda5091a8dca05232888c6291fa7b070728703a40b79f3';
function fail(code: CatalogueError['code']): never { throw new CatalogueError(code, 'Retained structure unavailable'); }
function active(signal?: AbortSignal) { if (signal?.aborted) fail('CANCELLED'); }
/** Shared source boundary accepts a branded, verified catalogue only. */
export async function inspectVerifiedRetainedStructure(catalogue: NativeCatalogue, request: unknown, signal?: AbortSignal) {
  active(signal);
  inspectJson(request, { maxBytes: 2048, maxDepth: 3, maxNodes: 8 });
  if (!request || typeof request !== 'object' || Array.isArray(request)) fail('VALIDATION_FAILED');
  const input = request as Record<string, unknown>;
  if (input.operation === 'list' ? Object.keys(input).join(',') !== 'operation'
    : input.operation !== 'inspect' || Object.keys(input).sort().join(',') !== 'operation,structureId'
      || typeof input.structureId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(input.structureId)) fail('VALIDATION_FAILED');
  const snapshot = catalogueSnapshot(catalogue);
  if (snapshot.manifest.id !== 'crystal:real:curated-v1' || snapshot.coverage.manifestSHA256 !== manifestSHA256
    || snapshot.coverage.content !== 'real' || snapshot.coverage.state !== 'complete-needed-kinds') fail('COVERAGE_UNAVAILABLE');
  const pack = { id: snapshot.manifest.id, version: snapshot.manifest.version,
    manifestSHA256: snapshot.coverage.manifestSHA256, catalogueHash: snapshot.hash };
  if (input.operation === 'list') {
    const structures = [...snapshot.tables.structures.values()].map(structure => {
      const phase = catalogue.get('phases', structure.phaseId);
      const compositionId = phase.compositionId;
      return { structureId: structure.id, phaseId: structure.phaseId, compositionId,
        formula: catalogue.get('compositions', compositionId).formulaLabel, sites: structure.sites.length };
    }).sort((a, b) => a.structureId.localeCompare(b.structureId, 'en'));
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
    scope: 'source-geometry-only', measuredPropertyInheritance: false, relaxationConditions: 'unverified' });
}
