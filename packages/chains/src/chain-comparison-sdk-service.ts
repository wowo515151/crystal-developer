import { inspectJson } from '../../contracts/src/json.ts';
import type { CatalogueRegistry } from '../../data/src/catalogue.ts';
import type { PubChemCapture } from './chain-a-study.ts';
import { prepareChainDAcquisition, runChainDAcquired, exportChainDAcquiredProject, reopenAnyChainDProject } from './chain-d-acquired.ts';
import { compareDeclaredChainF, inspectDeclaredChainFComparison } from './chain-f-service.ts';
import { snapshotChainFComparison } from './chain-f-comparison.ts';

// This boundary is deliberately narrower than the portable project ceiling.
const wireBytes = 1046528;
function check(value: unknown): asserts value {
  if (!value) throw Object.assign(new Error('Invalid bounded comparison request.'), { code: 'VALIDATION_FAILED' });
}
function active(signal?: AbortSignal) {
  if (signal?.aborted) throw Object.assign(new Error('Comparison request cancelled.'), { code: 'CANCELLED' });
}
function snapshot(raw: unknown, maxBytes = wireBytes): any {
  inspectJson(raw, { maxBytes, maxDepth: 16, maxNodes: 4096 });
  return JSON.parse(JSON.stringify(raw));
}
function exact(value: any, keys: string[]) {
  check(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)));
}
function bounded<T>(value: T): T {
  inspectJson(value, { maxBytes: wireBytes, maxDepth: 64, maxNodes: 25000 });
  return value;
}
export interface AcquiredChainDRequest {
  capture: PubChemCapture;
  siteIds: string[];
  cutoffAngstrom: number;
  modeCount: number;
}
/** Explicit preparation from caller-claimed retained data. No fetch or serialized handle. */
export async function runDeclaredAcquiredChainD(raw: AcquiredChainDRequest, signal?: AbortSignal) {
  const request = snapshot(raw, 73728);
  exact(request, ['capture','siteIds','cutoffAngstrom','modeCount']);
  check(Array.isArray(request.siteIds) && request.siteIds.length >= 2 && request.siteIds.length <= 32 &&
    new Set(request.siteIds).size === request.siteIds.length &&
    request.siteIds.every((id: unknown) => typeof id === 'string' && /^[A-Z][a-z]?[1-9]\d?$/.test(id)) &&
    Number.isFinite(request.cutoffAngstrom) && request.cutoffAngstrom > 0 && request.cutoffAngstrom <= 100 &&
    Number.isSafeInteger(request.modeCount) && request.modeCount >= 1 && request.modeCount < request.siteIds.length);
  active(signal);
  const prepared = await prepareChainDAcquisition(request.capture);
  active(signal);
  const result = await runChainDAcquired(prepared, request.siteIds, request.cutoffAngstrom, request.modeCount, signal);
  active(signal);
  const project = await exportChainDAcquiredProject(result);
  active(signal);
  return bounded({ trust: 'native-produced' as const, sourceCaptureTrust: 'caller-supplied-unverified' as const,
    scientificQualification: false as const, result, project });
}
export async function inspectDeclaredAcquiredChainDProject(raw: { project: string }, signal?: AbortSignal) {
  const request = snapshot(raw);
  exact(request, ['project']);
  check(typeof request.project === 'string' && request.project.length > 0);
  const project = request.project as string;
  active(signal);
  const envelope = JSON.parse(project);
  check(envelope?.revisions?.at(-1)?.document?.authoredRecords?.[0]?.kind === 'chain-d-acquired-native');
  const imported = await reopenAnyChainDProject(project);
  active(signal);
  return bounded({ ...imported, sourceCaptureTrust: 'caller-supplied-unverified' as const,
    scientificQualification: false as const, project });
}
/** The host registry alone supplies the cases and financial context. */
export async function compareDeclaredChainFBounded(raw: unknown, catalogues: CatalogueRegistry, signal?: AbortSignal) {
  const request = snapshotChainFComparison(raw);
  active(signal);
  const result = await compareDeclaredChainF(request, catalogues, signal);
  active(signal);
  return comparisonWire(result.trust, result.project, result.evidence.comparison);
}
export async function inspectDeclaredChainFComparisonBounded(raw: { project: string }, signal?: AbortSignal) {
  const request = snapshot(raw);
  exact(request, ['project']);
  check(typeof request.project === 'string' && request.project.length > 0);
  active(signal);
  const result = await inspectDeclaredChainFComparison({ project: request.project }, signal);
  active(signal);
  return comparisonWire(result.trust, result.project, result.evidence.comparison);
}

/** The portable project carries the complete evidence. The wire summary is derived
 * from that same validated evidence and never substitutes for the project. */
function comparisonWire(trust: 'native-produced' | 'integrity-checked-untrusted', project: string, comparison: any) {
  const ranking = comparison.ranking, target = ranking?.targets?.[0];
  return bounded({ kind: 'chain-f-comparison-wire' as const, version: 1 as const, trust, project,
    summary: { counts: comparison.counts, rows: comparison.rows, rankingState: ranking?.state ?? null,
      frontier: target?.frontier ?? null, weightedOrder: target?.weightedOrder ?? null } });
}
