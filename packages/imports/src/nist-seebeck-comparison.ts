import type { JsonRecord, NistSeebeckComparisonReadRequest } from '../../contracts/generated/dtos.js';
import { convertQuantity, type Quantity } from '../../core/src/properties.ts';
import { NativeNistTransportReferenceAuthorityV2, verifyNistTransportReferenceV2 } from '../../thermoelectric/src/nist-seebeck-reference-v2.ts';
import { canonicalPackJson } from '../../data/src/pack.ts';
import { fail, id, object, parseJSON, text } from './json.ts';

type HashText = (text: string) => Promise<string>;
const recordType = 'nist-seebeck-measurement-import-v1';
const method = 'nist-seebeck-exact-knot-residuals@1';

function quantity(value: unknown, unit: string): Quantity {
  const q = object(value, ['value', 'unit']);
  if (typeof q.value !== 'number' || !Number.isFinite(q.value) || Math.abs(q.value) > 1e100 || typeof q.unit !== 'string') fail('measurement.quantity');
  try { return convertQuantity(q as unknown as Quantity, unit); } catch { return fail('measurement.unit'); }
}

/** Import a bounded, explicitly synthetic measurement envelope as inert project evidence. */
export async function prepareNistMeasurement(textInput: string, projectId: string, hash: HashText): Promise<JsonRecord> {
  const input = object(parseJSON(textInput), ['schema', 'kind', 'id', 'version', 'referenceBindingSHA256', 'origin', 'rows']);
  id(input.id); text(input.version, 'measurement.version');
  if (input.schema !== 1 || input.kind !== 'nist-seebeck-measurement' || input.origin !== 'synthetic-fixture'
    || typeof input.referenceBindingSHA256 !== 'string' || !/^[a-f0-9]{64}$/.test(input.referenceBindingSHA256)
    || !Array.isArray(input.rows) || input.rows.length > 4096) fail('measurement.header');
  for (const raw of input.rows) {
    const row = object(raw, ['temperature', 'value', 'uncertainty']);
    const temperature = row.temperature === null ? null : quantity(row.temperature, 'K');
    if (temperature && (temperature.value <= 0 || temperature.value > 10000)) fail('measurement.temperature');
    if (row.value !== null) quantity(row.value, 'V/K');
    if (row.uncertainty !== null && quantity(row.uncertainty, 'V/K').value < 0) fail('measurement.uncertainty');
  }
  const body = { schema: 1, recordType, projectId, sourceText: textInput, sourceSHA256: await hash(textInput), input };
  const bindingSHA256 = await hash(canonicalPackJson(body));
  return { ...body, bindingSHA256 } as unknown as JsonRecord;
}

/** Reconstruct from the original text and verify the project binding before comparison. */
export async function verifyNistMeasurement(record: JsonRecord, projectId: string, hash: HashText): Promise<boolean> {
  try { return typeof record.sourceText === 'string' && canonicalPackJson(record) === canonicalPackJson(await prepareNistMeasurement(record.sourceText, projectId, hash)); }
  catch { return false; }
}

export async function compareNistMeasurement(records: readonly JsonRecord[], projectId: string, measurementId: string, version: string, hash: HashText) {
  const matches = records.filter(r => r.recordType === recordType && (r.input as JsonRecord)?.id === measurementId && (r.input as JsonRecord)?.version === version);
  if (matches.length !== 1 || !await verifyNistMeasurement(matches[0], projectId, hash)) fail('measurement.binding');
  const measurement = matches[0], input = measurement.input as JsonRecord;
  const refs = records.filter(r => r.kind === 'nist-srm3451-seebeck-reference-v2' && r.bindingSHA256 === input.referenceBindingSHA256);
  if (refs.length !== 1 || !await verifyNistTransportReferenceV2(refs[0], projectId, hash)) fail('reference.binding');
  const authority = new NativeNistTransportReferenceAuthorityV2(hash);
  const token = await authority.admit(refs[0], projectId);
  const verified = authority.inspect(token, NaN).reference;
  const table = verified.canonical as JsonRecord;
  const samples = table.samples as unknown as { temperatureK: number; seebeckVPerK: number; [key: string]: unknown }[];
  const rows = input.rows as unknown as { temperature: Quantity | null; value: Quantity | null; uncertainty: Quantity | null }[];
  const temperatures = rows.map(row => row.temperature === null ? null : quantity(row.temperature, 'K').value);
  const counts = new Map<number, number>();
  for (const t of temperatures) if (t !== null) counts.set(t, (counts.get(t) ?? 0) + 1);
  const points = rows.map((row, index) => {
    const temperatureK = temperatures[index], sample = samples.find(s => s.temperatureK === temperatureK);
    const observedVPerK = row.value === null ? null : quantity(row.value, 'V/K').value;
    const reference = sample ?? null;
    const status = temperatureK === null ? 'unknown-temperature' : counts.get(temperatureK)! > 1 ? 'ambiguous-duplicate' : !sample ? 'unmatched-temperature' : observedVPerK === null ? 'unknown-value' : 'matched';
    const residualVPerK = status === 'matched' ? observedVPerK! - sample!.seebeckVPerK : null;
    return { index, temperatureK, status, observedVPerK, residualVPerK, reference,
      experimentalUncertainty: row.uncertainty === null ? null : quantity(row.uncertainty, 'V/K').value,
      original: row };
  });
  const residuals = points.flatMap(p => p.residualVPerK === null ? [] : [p.residualVPerK]);
  const n = residuals.length;
  return { method, projectId, measurementBindingSHA256: measurement.bindingSHA256,
    measurementSourceSHA256: measurement.sourceSHA256, referenceBindingSHA256: refs[0].bindingSHA256,
    residualDefinition: 'observed-minus-reference', unit: 'V/K',
    scope: 'numerical-comparison-only', physicalIdentity: 'unknown', direction: 'unknown', statisticalSignificance: 'not-assessed',
    referenceMetadata: { source: (verified.documentary as JsonRecord).source, material: (verified.documentary as JsonRecord).material,
      certification: (verified.documentary as JsonRecord).certification, caveats: (verified.documentary as JsonRecord).caveats,
      rights: (verified.documentary as JsonRecord).rights },
    counts: { matched: n, unmatched: points.filter(p => p.status === 'unmatched-temperature').length,
      unknown: points.filter(p => p.status === 'unknown-value' || p.status === 'unknown-temperature').length, ambiguous: points.filter(p => p.status === 'ambiguous-duplicate').length },
    maeVPerK: n ? residuals.reduce((s, v) => s + Math.abs(v), 0) / n : null,
    rmseVPerK: n ? Math.sqrt(residuals.reduce((s, v) => s + v * v, 0) / n) : null,
    points };
}

/** Read-only, project-bound facade over the same imported-measurement calculation. */
export async function readNistSeebeckComparison(records: readonly JsonRecord[], projectId: string, revision: number,
  request: NistSeebeckComparisonReadRequest, hash: HashText): Promise<JsonRecord> {
  if (request.projectId !== projectId || request.expectedRevision !== revision) fail('project.revision', 'REVISION_CONFLICT');
  if (!Number.isSafeInteger(request.offset) || request.offset < 0 || request.offset > 4096 ||
    !Number.isSafeInteger(request.limit) || request.limit < 1 || request.limit > 20) fail('comparison.page');
  const matches = records.filter(r => r.recordType === recordType && r.bindingSHA256 === request.measurementBindingSHA256);
  if (matches.length !== 1 || !await verifyNistMeasurement(matches[0], projectId, hash)) fail('measurement.binding');
  const input = matches[0].input as JsonRecord;
  if (input.referenceBindingSHA256 !== request.referenceBindingSHA256 || typeof input.id !== 'string' || typeof input.version !== 'string') fail('reference.binding');
  const result = await compareNistMeasurement(records, projectId, input.id, input.version, hash);
  if (result.measurementBindingSHA256 !== request.measurementBindingSHA256 || result.referenceBindingSHA256 !== request.referenceBindingSHA256) fail('comparison.binding');
  return JSON.parse(JSON.stringify({ ...result, projectRevision: revision, total: result.points.length,
    offset: request.offset, limit: request.limit, points: result.points.slice(request.offset, request.offset + request.limit) })) as JsonRecord;
}
