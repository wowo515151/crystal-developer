import { inspectJson } from '../../contracts/src/json.ts';
import { canonical, freeze } from '../../imports/src/json.ts';
import { calculateTeBi2Te3OutOfPlaneReference } from '../../thermoelectric/src/source-reference.ts';

export interface TeFilmProductContextRequest {
  readonly form: 'thin-film' | 'thermoelectric-leg' | 'powder';
  readonly direction: 'out-of-plane' | 'in-plane';
  readonly temperatureK: number;
}
const fail = () => Object.assign(Error('Invalid product-context request.'), { code: 'VALIDATION_FAILED' });
/** Compare a requested product context to the retained source-class conditions. */
export async function compareTeBi2Te3FilmProductContext(raw: unknown) {
  inspectJson(raw, { maxBytes: 1024, maxDepth: 3, maxNodes: 16 });
  const request = raw as TeFilmProductContextRequest;
  if (!request || typeof request !== 'object' || Array.isArray(request) ||
    Object.keys(request).length !== 3 || !['form','direction','temperatureK'].every(k => Object.hasOwn(request, k)) ||
    !['thin-film','thermoelectric-leg','powder'].includes(request.form) ||
    !['out-of-plane','in-plane'].includes(request.direction) ||
    !Number.isFinite(request.temperatureK) || request.temperatureK <= 0 || request.temperatureK > 10000) throw fail();
  const selected = freeze(JSON.parse(canonical(request)) as TeFilmProductContextRequest);
  const reference = await calculateTeBi2Te3OutOfPlaneReference();
  const source = reference.sourceSnapshot, curve = reference.curves[0];
  const form = curve.context.form === 'highly oriented electrodeposited Bi2Te3 thin-film class'
    ? 'thin-film' as const : null;
  const direction = curve.context.direction === 'out-of-plane, perpendicular to substrate'
    ? 'out-of-plane' as const : null;
  const temperatureK = source.point.temperature.unit === 'K' ? source.point.temperature.value : null;
  const checks = {
    form: form === null ? 'unknown' : form === selected.form ? 'matches-source-class' : 'mismatch',
    direction: direction === null ? 'unknown' : direction === selected.direction ? 'matches-source-context' : 'mismatch',
    temperature: temperatureK === null ? 'unknown' : temperatureK === selected.temperatureK ? 'matches-source-point' : 'unreported'
  };
  return freeze({ kind: 'te-film-product-context-comparison@1' as const, request: selected, checks,
    source: { doi: source.source.doi, snapshotSHA256: reference.sourceSnapshotSHA256,
      license: source.source.license, attribution: source.source.attributionNotice,
      specimen: curve.identity.specimenId, form, direction, temperatureK,
      curveSHA256: reference.curves.map(c => c.inputSHA256) },
    status: Object.values(checks).every(value => value.startsWith('matches-'))
      ? 'source-context-match-only' as const : 'abstained' as const,
    productQualification: 'not-established' as const, uniqueSpecimen: 'not-established' as const,
    manufacturingRoute: 'unknown' as const, acceptedCost: 'unknown' as const, scientificAdmission: false as const });
}
