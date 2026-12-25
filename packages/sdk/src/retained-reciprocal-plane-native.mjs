/** Fixed native-only source-to-operator path and explicit history recheck. */
import { inspectJson } from '../../contracts/src/json.ts';
import { canonical, freeze } from '../../imports/src/json.ts';
import { sha256Text } from '../../chains/src/sha256.ts';
import { executeRetainedReciprocalPlane } from '../../../apps/headless/src/retained-reciprocal-plane.ts';
import { inspectRetainedStructure } from './retained-structure-native.mjs';
import { projectRetainedGeometry } from './retained-geometry-native.mjs';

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

/**
 * Recheck one explicit current selection against an owned @3 history envelope.
 * The envelope is bounded untrusted evidence: it is authenticated only for
 * accidental corruption, never as an authorization or trusted result source.
 * Inspection validates the complete retained catalogue screen without running
 * an operator; only a matching completed row reaches the existing explicit
 * current-only recomputation path.
 */
export async function recheckRetainedPlaneHistoryEnvelope(text, current, projectId = null, signal) {
  if (signal?.aborted) unavailable('CANCELLED');
  if (typeof text !== 'string' || new TextEncoder().encode(text).length > 65536) unavailable('RESOURCE_LIMIT');
  try { inspectJson(current, { maxBytes: 8192, maxDepth: 8, maxNodes: 64 }); }
  catch { unavailable('VALIDATION_FAILED'); }
  if (!exact(current, ['structureId','millerIndices']) || typeof current.structureId !== 'string' ||
      !Array.isArray(current.millerIndices) || current.millerIndices.length !== 3 ||
      !current.millerIndices.every(Number.isSafeInteger) ||
      !(projectId === null || (typeof projectId === 'string' && projectId.length <= 160))) unavailable('VALIDATION_FAILED');
  let envelope;
  try { envelope = JSON.parse(text); inspectJson(envelope, { maxBytes: 65536, maxDepth: 12, maxNodes: 4096 }); }
  catch { unavailable('VALIDATION_FAILED'); }
  if (!exact(envelope, ['body','sha256']) || !digest(envelope.sha256) || !envelope.body ||
      !exact(envelope.body, ['schema','projectId','pack','millerIndices','rows'])) unavailable('VALIDATION_FAILED');
  const body = envelope.body;
  if (body.schema !== 'retained-plane-history@3' || body.projectId !== projectId ||
      !(body.projectId === null || typeof body.projectId === 'string' && body.projectId.length <= 160) ||
      canonical(body.pack) !== canonical(pack) || !Array.isArray(body.millerIndices) || body.millerIndices.length !== 3 ||
      !body.millerIndices.every(Number.isSafeInteger) || canonical(body.millerIndices) !== canonical(current.millerIndices) ||
      !Array.isArray(body.rows) || body.rows.length < 1 || body.rows.length > 28 ||
      await sha256Text(canonical(body)) !== envelope.sha256) unavailable('VALIDATION_FAILED');
  const listing = await inspectRetainedStructure({ operation: 'list' }, signal);
  if (signal?.aborted) unavailable('CANCELLED');
  const listedPack = { id: listing.pack.id, version: listing.pack.version, manifestSHA256: listing.pack.manifestSHA256 };
  if (canonical(listedPack) !== canonical(pack) || body.rows.length !== listing.structures.length) unavailable('VALIDATION_FAILED');
  const selections = new Map(listing.structures.map(row => [row.structureId, row]));
  const savedById = new Map();
  for (const row of body.rows) {
    if (!exact(row, ['structureId','sites','applicable','reason','binding','state','distance','digest','unit','valueBindingSHA256']) ||
        typeof row.structureId !== 'string' || !Number.isSafeInteger(row.sites) || row.sites < 1 ||
        typeof row.applicable !== 'boolean' || !(row.reason === null || typeof row.reason === 'string') ||
        !(row.binding === null || digest(row.binding)) ||
        !['completed','failed','pending','dispatched','cancelled','excluded'].includes(row.state) ||
        !selections.has(row.structureId) || savedById.has(row.structureId) ||
        row.sites !== selections.get(row.structureId).sites) unavailable('VALIDATION_FAILED');
    const completed = row.state === 'completed';
    if (completed ? (!row.applicable || row.reason !== null || !digest(row.binding) || !digest(row.digest) ||
        row.unit !== 'angstrom' || !Number.isFinite(row.distance) || row.distance <= 0 || !digest(row.valueBindingSHA256) ||
        await sha256Text(canonical({ schema: 'retained-plane-history-result@2', distance: row.distance,
          unit: row.unit, artifactSHA256: row.digest })) !== row.valueBindingSHA256)
      : (row.distance !== null || row.digest !== null || row.unit !== null || row.valueBindingSHA256 !== null))
      unavailable('VALIDATION_FAILED');
    if (row.applicable && row.state === 'excluded' || !row.applicable && row.state !== 'excluded') unavailable('VALIDATION_FAILED');
    savedById.set(row.structureId, row);
  }
  if (savedById.size !== selections.size || [...selections.keys()].some(id => !savedById.has(id))) unavailable('VALIDATION_FAILED');
  const projected = await projectRetainedGeometry({ structureIds: [...selections.keys()], millerIndices: body.millerIndices }, signal);
  if (signal?.aborted) unavailable('CANCELLED');
  if (projected.operatorExecution !== 'not-run' || projected.entries.length !== body.rows.length) unavailable('DATA_CORRUPT');
  for (const entry of projected.entries) {
    const row = savedById.get(entry.structureId), eligible = entry.status === 'projected';
    if (!row || row.applicable !== eligible || row.reason !== (eligible ? null : entry.reason ?? null) ||
        row.binding !== (entry.bindingSHA256 ?? null) || (eligible && !digest(row.binding))) unavailable('VALIDATION_FAILED');
  }
  const retainedRow = savedById.get(current.structureId);
  if (!retainedRow) unavailable('VALIDATION_FAILED');
  if (!retainedRow.applicable || retainedRow.state !== 'completed') return freeze({
    schema: 'retained-plane-history-recheck@2', trust: 'caller-unverified', executed: false, state: 'unknown',
    reason: retainedRow.applicable ? 'previous-' + retainedRow.state : 'excluded-no-plane-result',
    previous: { distance: retainedRow.distance, unit: retainedRow.unit, digest: retainedRow.digest,
      sourceBinding: retainedRow.binding }, current: null
  });
  const result = await recheckRetainedPlaneHistory({ current, retained: { structureId: retainedRow.structureId,
    millerIndices: [...body.millerIndices], sourceBinding: retainedRow.binding, state: retainedRow.state,
    distance: retainedRow.distance, unit: retainedRow.unit, digest: retainedRow.digest, pack: body.pack } }, signal);
  return freeze({ ...result, schema: 'retained-plane-history-recheck@2', envelopeSchema: body.schema });
}
