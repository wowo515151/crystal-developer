import { canonicalPackJson } from '../../../packages/data/src/pack.ts';
import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { compareRetainedCellGeometry, reviewDeclaredOrbitalBasis, inspectDeclaredBandRows, inspectDeclaredSpinorProjection, selectDeclaredBandShare } from '../../../packages/data/src/retained-cell-correspondence.ts';
import { inspectRetainedStructure } from './retained-structure-host.ts';

function fail(code: string): never { throw Object.assign(Error('Retained cell comparison unavailable'), { code }); }

/** Re-read the named selection, then compare supplied cell bytes within its declared basis. */
export async function compareRetainedCell(request: unknown, signal?: AbortSignal) {
  const { selected, input } = await verifiedCellInput(request, signal);
  return correspondenceReport(selected, input, signal);
}

/** A separate caller leaves the v1 cell comparison contract closed. */
export async function inspectDeclaredOrbitalBasis(request: unknown, signal?: AbortSignal) {
  if (signal?.aborted) fail('CANCELLED');
  inspectJson(request, { maxBytes: 32768, maxDepth: 12, maxNodes: 3500 });
  if (!request || typeof request !== 'object' || Array.isArray(request) || !Object.hasOwn(request, 'assignments'))
    fail('VALIDATION_FAILED');
  const { assignments, ...cell } = JSON.parse(JSON.stringify(request));
  const { selected, input } = await verifiedCellInput(cell, signal);
  const report = reviewDeclaredOrbitalBasis(selected.structure, input.externalCell, assignments, signal);
  return { ...report, structureSHA256: selected.structureSHA256, pack: selected.pack, sources: selected.sources };
}

async function verifiedCellInput(request: unknown, signal?: AbortSignal) {
  if (signal?.aborted) fail('CANCELLED');
  inspectJson(request, { maxBytes: 16384, maxDepth: 12, maxNodes: 1800 });
  if (!request || typeof request !== 'object' || Array.isArray(request)) fail('VALIDATION_FAILED');
  const snapshot = JSON.parse(JSON.stringify(request)) as Record<string, unknown>;
  const input = snapshot;
  if (Object.keys(input).sort().join(',') !== 'externalCell,pack,structureId,structureSHA256' ||
      typeof input.structureId !== 'string' || typeof input.structureSHA256 !== 'string' ||
      !/^[a-f0-9]{64}$/.test(input.structureSHA256) || !input.pack || typeof input.pack !== 'object' || Array.isArray(input.pack))
    fail('VALIDATION_FAILED');
  const selected = await inspectRetainedStructure({ operation: 'inspect', structureId: input.structureId }, signal);
  if (signal?.aborted) fail('CANCELLED');
  if (selected.structureSHA256 !== input.structureSHA256 || canonicalPackJson(selected.pack) !== canonicalPackJson(input.pack))
    fail('STALE_SELECTION');
  return { selected, input };
}

export async function inspectSuppliedBandRows(request: unknown, signal?: AbortSignal) {
  if (signal?.aborted) fail('CANCELLED');
  inspectJson(request, { maxBytes: 98304, maxDepth: 12, maxNodes: 9000 });
  if (!request || typeof request !== 'object' || Array.isArray(request) || !Object.hasOwn(request,'assignments'))
    fail('VALIDATION_FAILED');
  const { assignments, projection, selection, ...cell } = JSON.parse(JSON.stringify(request));
  const { selected, input } = await verifiedCellInput(cell, signal);
  if (projection && typeof projection === 'object' && !Array.isArray(projection) &&
      (projection as Record<string, unknown>).convention === 'spinor-total-fractions@2') {
    if (selection !== undefined) fail('UNSUPPORTED_CAPABILITY');
    return inspectDeclaredSpinorProjection(selected.structure, selected, input.externalCell, assignments, projection, signal);
  }
  const report = inspectDeclaredBandRows(selected.structure, selected, input.externalCell, assignments, projection, signal);
  return selection === undefined ? report : { ...report, selectedShare: selectDeclaredBandShare(report, selection) };
}

function correspondenceReport(selected: Awaited<ReturnType<typeof inspectRetainedStructure>>, input: Record<string, unknown>, signal?: AbortSignal) {
  const comparison = compareRetainedCellGeometry(selected.structure, input.externalCell, signal);
  return Object.freeze({ schema: 'retained-cell-correspondence@1', selection: {
    structureId: selected.structure.id, structureSHA256: selected.structureSHA256, pack: selected.pack,
    sourceRecord: selected.structure.provenance.sources[0]?.originalRecord, sources: selected.sources
  }, comparison, modelAvailable: false, scope: 'same-basis-cell-species-and-site-correspondence-only' });
}
