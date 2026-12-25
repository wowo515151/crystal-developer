/** Fixed native-only source-to-operator path and explicit history recheck. */
import { inspectJson } from '../../contracts/src/json.ts';
import { canonical, freeze } from '../../imports/src/json.ts';
import { executeRetainedReciprocalPlane } from '../../../apps/headless/src/retained-reciprocal-plane.ts';

export { executeRetainedReciprocalPlane };

const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).sort().join(',') === [...keys].sort().join(',');
const unavailable = code => { throw Object.assign(Error('Retained plane history recheck unavailable.'), { code }); };
const pack = Object.freeze({ id: 'crystal:real:curated-v1', version: 'v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955',
  manifestSHA256: '1a347d14de82845259eda5091a8dca05232888c6291fa7b070728703a40b79f3' });

/**
 * Explicitly calculate the separately supplied current selection, then compare
 * it with inert retained row values. The retained row never supplies solver
 * inputs. A different or incomplete row returns unknown without execution.
 */
export async function recheckRetainedPlaneHistory(request, signal) {
  if (signal?.aborted) unavailable('CANCELLED');
  inspectJson(request, { maxBytes: 8192, maxDepth: 8, maxNodes: 64 });
  if (!exact(request, ['current','retained']) || !exact(request.current, ['structureId','millerIndices']) ||
      !exact(request.retained, ['structureId','millerIndices','sourceBinding','state','distance','unit','digest','pack']))
    unavailable('VALIDATION_FAILED');
  const { current, retained } = request;
  const validSelection = row => typeof row.structureId === 'string' && Array.isArray(row.millerIndices) &&
    row.millerIndices.length === 3 && row.millerIndices.every(Number.isSafeInteger);
  if (!validSelection(current) || !validSelection(retained)) unavailable('VALIDATION_FAILED');
  const statuses = ['completed','failed','pending','dispatched','cancelled','excluded'];
  if (!statuses.includes(retained.state) || canonical(retained.pack) !== canonical(pack)) unavailable('VALIDATION_FAILED');
  const completed = retained.state === 'completed';
  if (completed ? (!digest(retained.sourceBinding) || !digest(retained.digest) || retained.unit !== 'angstrom' ||
      !Number.isFinite(retained.distance) || retained.distance <= 0)
    : (retained.distance !== null || retained.digest !== null || retained.unit !== null ||
      (retained.sourceBinding !== null && !digest(retained.sourceBinding)))) unavailable('VALIDATION_FAILED');
  const base = { schema: 'retained-plane-history-recheck@1', trust: 'caller-unverified', executed: false,
    state: 'unknown', reason: 'previous-' + retained.state, previous: { distance: retained.distance,
      unit: retained.unit, digest: retained.digest, sourceBinding: retained.sourceBinding }, current: null };
  if (!completed) return freeze(base);
  if (retained.structureId !== current.structureId || canonical(retained.millerIndices) !== canonical(current.millerIndices))
    return freeze({ ...base, reason: 'source-selection-binding-changed' });
  if (signal?.aborted) unavailable('CANCELLED');
  const observation = await executeRetainedReciprocalPlane({ structureId: current.structureId,
    millerIndices: [...current.millerIndices] }, signal);
  if (signal?.aborted) unavailable('CANCELLED');
  const projection = observation.result.inputs.projection;
  const output = observation.result.outputs[0]?.artifact;
  const now = { structureId: projection.structureId, millerIndices: [...projection.operatorInput.millerIndices],
    sourceBinding: projection.bindingSHA256, source: projection.source, distance: output?.value?.plane?.dSpacingAngstrom,
    unit: projection.reciprocalUnits === 'inverse-angstrom' ? 'angstrom' : null, digest: output?.sha256 };
  if (!output || !digest(now.sourceBinding) || !digest(now.digest) || !Number.isFinite(now.distance) || now.unit !== 'angstrom')
    unavailable('DATA_CORRUPT');
  const currentPack = { id: now.source.pack.id, version: now.source.pack.version,
    manifestSHA256: now.source.pack.manifestSHA256 };
  const identityMatches = canonical(currentPack) === canonical(retained.pack) &&
    now.structureId === retained.structureId && canonical(now.millerIndices) === canonical(retained.millerIndices) &&
    now.sourceBinding === retained.sourceBinding && now.unit === retained.unit;
  if (!identityMatches) return freeze({ ...base, executed: true, reason: 'source-selection-binding-changed',
    current: { ...now, artifact: observation.result.outputs[0].artifact } });
  const matched = retained.distance === now.distance && retained.digest === now.digest;
  return freeze({ ...base, executed: true, state: matched ? 'matched' : 'different',
    reason: matched ? 'exact-distance-and-artifact-match' : 'distance-or-artifact-differs',
    current: { ...now, artifact: observation.result.outputs[0].artifact } });
}
