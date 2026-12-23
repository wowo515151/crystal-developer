import { inspectJson } from '../../contracts/src/json.ts';
import { fractionalToCartesian } from '../../core/src/structures.ts';
import { canonicalPackJson } from '../../data/src/pack.ts';
import { sha256Text } from '../../chains/src/sha256.ts';
import { validateFirstPartyCellReciprocalPlaneInput } from '../../../dataviewer/solvers/adapters/first-party-cell-reciprocal-plane-contract.mjs';
import { inspectVerifiedRetainedStructure } from '../../data/src/retained-structure.ts';
import type { NativeCatalogue } from '../../data/src/catalogue.ts';

function fail(code: string): never { throw Object.assign(Error('Retained geometry projection unavailable'), { code }); }
function active(signal?: AbortSignal) { if (signal?.aborted) fail('CANCELLED'); }
function primitive(indices: number[]): boolean {
  const gcd = (a: number, b: number): number => b ? gcd(b, a % b) : Math.abs(a);
  return gcd(gcd(indices[0], indices[1]), indices[2]) === 1;
}
/** Source-bound projection for the existing reciprocal-plane input contract.
 * This validates geometry and explicit parameters without executing the operator.
 */
export async function projectVerifiedRetainedGeometry(catalogue: NativeCatalogue, request: unknown, signal?: AbortSignal) {
  active(signal);
  inspectJson(request, { maxBytes: 8192, maxDepth: 4, maxNodes: 40, maxArrayLength: 28 });
  if (!request || typeof request !== 'object' || Array.isArray(request)) fail('VALIDATION_FAILED');
  const r = request as Record<string, unknown>;
  if (Object.keys(r).sort().join(',') !== 'millerIndices,structureIds' || !Array.isArray(r.structureIds)
    || r.structureIds.length < 1 || r.structureIds.length > 28
    || r.structureIds.some(id => typeof id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(id))
    || new Set(r.structureIds).size !== r.structureIds.length || !Array.isArray(r.millerIndices)
    || r.millerIndices.length !== 3 || r.millerIndices.some(n => !Number.isSafeInteger(n) || Math.abs(n) > 20)
    || !primitive(r.millerIndices as number[])) fail('VALIDATION_FAILED');
  const ids = [...r.structureIds] as string[], indices = [...r.millerIndices] as number[];
  const entries: unknown[] = [];
  let eligible = 0, projected = 0;
  for (const id of ids) {
    active(signal);
    let selected;
    try { selected = await inspectVerifiedRetainedStructure(catalogue, { operation: 'inspect', structureId: id }, signal); }
    catch (error) {
      if ((error as { code?: string }).code !== 'NOT_FOUND') throw error;
      entries.push({ structureId: id, status: 'missing' }); continue;
    }
    if (!('structure' in selected)) fail('DATA_CORRUPT');
    const { structure, pack, structureSHA256, sources } = selected;
    const source = { representation: 'retained-jarvis-periodic-structure@1', structureId: structure.id,
      phaseId: structure.phaseId, pack, structureSHA256, sources };
    const unsupported = (reason: string) => entries.push({ structureId: id, status: 'unsupported', reason, source });
    if (structure.periodic.length !== 3 || !structure.periodic.every(Boolean)) { unsupported('Three periodic axes required'); continue; }
    if (structure.sites.length < 1 || structure.sites.length > 12) { unsupported('Operator supports 1–12 sites'); continue; }
    if (structure.sites.some(site => site.species.length !== 1 || site.species[0].occupancy !== 1)) {
      unsupported('Ordered, fully occupied sites required'); continue;
    }
    const mapping = structure.sites.map((site, index) => {
      const fractional = site.fractional.map(x => x >= 0 && x < 1 ? x : x - Math.floor(x));
      return { sourceIndex: index, sourceSiteId: site.id, label: 'site-' + (index + 1),
        element: site.species[0].element, occupancy: site.species[0].occupancy,
        sourceFractional: site.fractional, fractionalCoordinates: fractional,
        cartesianAngstrom: fractionalToCartesian(structure.lattice, site.fractional) };
    });
    const [a, b, c] = structure.lattice.vectors;
    let operatorInput;
    try {
      operatorInput = validateFirstPartyCellReciprocalPlaneInput({ latticeVectorsAngstrom: { a, b, c },
        fractionalSites: mapping.map(site => ({ label: site.label, fractionalCoordinates: site.fractionalCoordinates })),
        millerIndices: indices });
    } catch { unsupported('Cell exceeds the reviewed reciprocal-plane input limits'); continue; }
    eligible++;
    const bindingSHA256 = await sha256Text(canonicalPackJson({ source, operatorInput, mapping }));
    active(signal);
    entries.push({ structureId: id, status: 'projected', source, bindingSHA256,
      geometry: { kind: 'periodic-cell-geometry@1', frame: 'fractional-in-source-lattice',
        lengthUnits: 'angstrom', periodicAxes: [1, 1, 1], latticeVectorsAngstrom: { a, b, c },
        fractionalSites: operatorInput.fractionalSites, siteMapping: mapping },
      operatorInput, method: 'first-party-cell-reciprocal-plane@1',
      reciprocalConvention: 'A^-T-no-2pi', reciprocalUnits: 'inverse-angstrom' });
    projected++;
  }
  active(signal);
  return { scope: 'operator-input-projection-only', operatorExecution: 'not-run',
    measuredPropertyInheritance: false, counts: { requested: ids.length, attempted: ids.length, eligible, projected },
    entries };
}
