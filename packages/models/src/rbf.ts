import { inspectJson } from '../../contracts/src/json.ts';
import { freeze } from '../../imports/src/json.ts';

export const rbfLimits = Object.freeze({ dimensions: 32, landmarks: 16, rows: 512, bytes: 131072, absolute: 1e100,
  minimumScale: 1e-100, maximumScale: 1e100, scaled: 1e6, minimumWidth: 1e-6, maximumWidth: 1e6 });
export const rbfFormat = 'rbf-landmark-f64-v1' as const;
export const rbfSelection = 'train-only-target-blind-farthest-point-v1' as const;
export const rbfObjective = 'sum(w*(y-intercept-normalizedPhi*beta)^2)/sum(w)+lambda*sum(beta^2); unpenalized intercept' as const;
export class RbfError extends Error {
  readonly code = 'RBF_NUMERICAL_REJECTED'; readonly field: string;
  constructor(field: string) { super('Numerical RBF request rejected'); this.name = 'RbfError'; this.field = field; }
}
function reject(field: string): never { throw new RbfError(field); }
function bounded(raw: unknown, bytes: number = rbfLimits.bytes): void { inspectJson(raw, { maxBytes: bytes, maxDepth: 12, maxNodes: 10000, maxArrayLength: 1024, maxProperties: 32 }); }
function object(raw: unknown, fields: readonly string[]): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) reject('CLOSED_FIELDS');
  const data = raw as Record<string, unknown>;
  if (Object.keys(data).some(key => !fields.includes(key)) || fields.some(key => !Object.hasOwn(data, key))) reject('CLOSED_FIELDS');
  return data;
}
function number(raw: unknown, bound: number = rbfLimits.absolute): asserts raw is number { if (typeof raw !== 'number' || !Number.isFinite(raw) || Math.abs(raw) > bound) reject('NUMERIC_RANGE'); }
function positive(raw: unknown, lower: number, upper: number): asserts raw is number { number(raw, upper); if (raw < lower) reject('POSITIVE_RANGE'); }
function integer(raw: unknown, lower: number, upper: number): asserts raw is number { number(raw, upper); if (!Number.isSafeInteger(raw) || raw < lower) reject('INTEGER_RANGE'); }
function vector(raw: unknown, dimension?: number, bound: number = rbfLimits.absolute): asserts raw is number[] {
  if (!Array.isArray(raw) || raw.length < 1 || raw.length > rbfLimits.dimensions || dimension !== undefined && raw.length !== dimension) reject('VECTOR_SHAPE');
  for (const value of raw) number(value, bound);
}
function hash(raw: unknown): void { if (typeof raw !== 'string' || !/^[a-f0-9]{64}$/.test(raw)) reject('TRAINING_HASH'); }
export interface NumericalRbfModel {
  schemaVersion: 1; format: typeof rbfFormat; scope: 'synthetic-numerical-foundation'; descriptorSemantics: 'unassigned-vector-no-physical-domain';
  input: { dimensions: number; means: number[]; scales: number[]; supportBounds: { min: number; max: number }[] };
  kernel: { width: number; centres: number[][]; selection: typeof rbfSelection };
  affine: { means: number[]; scales: number[]; weights: number[]; intercept: number };
  output: { dimensions: 1; unit: 'unassigned'; minimum: number; maximum: number };
  training: { rows: number; uniqueVectors: number; requestedLandmarks: number; vectorSHA256: string; fittingSHA256: string;
    regularization: number; baseline: number; objective: typeof rbfObjective; objectiveValue: number; relativeResidual: number };
}
/** Closed numerical format only. Parsing JSON never grants ModelAuthority admission. */
export function parseRbf(raw: unknown): Readonly<NumericalRbfModel> {
  bounded(raw); const data = object(raw, ['schemaVersion', 'format', 'scope', 'descriptorSemantics', 'input', 'kernel', 'affine', 'output', 'training']);
  if (data.schemaVersion !== 1 || data.format !== rbfFormat || data.scope !== 'synthetic-numerical-foundation' || data.descriptorSemantics !== 'unassigned-vector-no-physical-domain') reject('MODEL_FORMAT_SCOPE');
  const input = object(data.input, ['dimensions', 'means', 'scales', 'supportBounds']); integer(input.dimensions, 1, rbfLimits.dimensions);
  vector(input.means, input.dimensions); vector(input.scales, input.dimensions); for (const value of input.scales) positive(value, rbfLimits.minimumScale, rbfLimits.maximumScale);
  if (!Array.isArray(input.supportBounds) || input.supportBounds.length !== input.dimensions) reject('SUPPORT_SHAPE');
  for (const [index, rawBound] of input.supportBounds.entries()) { const bound = object(rawBound, ['min', 'max']); number(bound.min); number(bound.max); if (bound.min > input.means[index] || bound.max < input.means[index]) reject('SUPPORT_MEAN'); }
  const kernel = object(data.kernel, ['width', 'centres', 'selection']); positive(kernel.width, rbfLimits.minimumWidth, rbfLimits.maximumWidth);
  if (kernel.selection !== rbfSelection || !Array.isArray(kernel.centres) || kernel.centres.length < 1 || kernel.centres.length > rbfLimits.landmarks) reject('LANDMARK_SHAPE');
  const seen = new Set<string>();
  for (const rawCenter of kernel.centres) {
    vector(rawCenter, input.dimensions, rbfLimits.scaled); const key = JSON.stringify(rawCenter); if (seen.has(key)) reject('DUPLICATE_LANDMARK'); seen.add(key);
    for (const [index, value] of rawCenter.entries()) { const bound = input.supportBounds[index] as { min: number; max: number }; if (value < (bound.min - input.means[index]) / input.scales[index] || value > (bound.max - input.means[index]) / input.scales[index]) reject('LANDMARK_OUT_OF_SUPPORT'); }
  }
  const affine = object(data.affine, ['means', 'scales', 'weights', 'intercept']);
  for (const key of ['means', 'scales', 'weights']) { vector(affine[key], kernel.centres.length); if (key === 'means' && (affine[key] as number[]).some(value => value < 0 || value > 1)) reject('BASIS_MEAN'); if (key === 'scales') for (const value of affine[key] as number[]) positive(value, rbfLimits.minimumScale, rbfLimits.maximumScale); }
  number(affine.intercept);
  const output = object(data.output, ['dimensions', 'unit', 'minimum', 'maximum']); if (output.dimensions !== 1 || output.unit !== 'unassigned') reject('OUTPUT_SCOPE'); number(output.minimum); number(output.maximum); if (output.minimum > output.maximum) reject('OUTPUT_BOUNDS');
  const training = object(data.training, ['rows', 'uniqueVectors', 'requestedLandmarks', 'vectorSHA256', 'fittingSHA256', 'regularization', 'baseline', 'objective', 'objectiveValue', 'relativeResidual']);
  integer(training.rows, 1, rbfLimits.rows); integer(training.uniqueVectors, 1, rbfLimits.rows); integer(training.requestedLandmarks, 1, rbfLimits.landmarks);
  if (training.uniqueVectors > training.rows || kernel.centres.length !== Math.min(training.requestedLandmarks, training.uniqueVectors)) reject('TRAINING_LANDMARK_COUNT');
  hash(training.vectorSHA256); hash(training.fittingSHA256); positive(training.regularization, 1e-6, 1e6); number(training.baseline); positive(training.objectiveValue, 0, 1e300); positive(training.relativeResidual, 0, 1e-10); if (training.objective !== rbfObjective) reject('OBJECTIVE_SCOPE');
  return freeze(JSON.parse(JSON.stringify(raw)) as NumericalRbfModel);
}
/** Gaussian primary definition: exp(-||a-b||^2/(2*width^2)); bounded scalar work. */
export function gaussian(rawLeft: unknown, rawRight: unknown, rawWidth: unknown): number {
  bounded([rawLeft, rawRight, rawWidth], 8192); vector(rawLeft, undefined, rbfLimits.scaled); vector(rawRight, rawLeft.length, rbfLimits.scaled); positive(rawWidth, rbfLimits.minimumWidth, rbfLimits.maximumWidth);
  let squared = 0; for (let i = 0; i < rawLeft.length; i++) { const delta = rawLeft[i] - rawRight[i]; squared += delta * delta; }
  return Math.exp(-squared / (2 * rawWidth * rawWidth));
}
export type NumericalRbfResult = Readonly<{ status: 'evaluated'; value: number; basis: readonly number[]; scientificAdmission: false; nativeAdmission: false }
  | { status: 'abstained'; reason: string; scientificAdmission: false; nativeAdmission: false }>;
export function evaluateRbf(rawModel: unknown, rawVector: unknown): NumericalRbfResult {
  const model = parseRbf(rawModel); bounded(rawVector, 4096); vector(rawVector, model.input.dimensions);
  const abstain = (reason: string): NumericalRbfResult => freeze({ status: 'abstained' as const, reason, scientificAdmission: false as const, nativeAdmission: false as const });
  if (rawVector.some((value, i) => value < model.input.supportBounds[i].min || value > model.input.supportBounds[i].max)) return abstain('INPUT_OUT_OF_SUPPORT');
  const scaled: number[] = [];
  for (const [index, value] of rawVector.entries()) { const difference = value - model.input.means[index], item = difference / model.input.scales[index]; if (!Number.isFinite(item) || Math.abs(item) > rbfLimits.scaled || item === 0 && difference !== 0) return abstain('NORMALIZATION_RANGE'); scaled.push(item); }
  return evaluateBasis(model, scaled);
}
/** Native feature preparation has already applied the exact frozen input normalizer.
 * This numerical entry point grants no native authority and must not standardize twice.
 */
export function evaluateStandardizedRbf(rawModel: unknown, rawVector: unknown): NumericalRbfResult {
  const model = parseRbf(rawModel); bounded(rawVector, 4096); vector(rawVector, model.input.dimensions, rbfLimits.scaled);
  if (rawVector.some((value, i) => value < (model.input.supportBounds[i].min - model.input.means[i]) / model.input.scales[i]
      || value > (model.input.supportBounds[i].max - model.input.means[i]) / model.input.scales[i])) {
    return freeze({ status: 'abstained', reason: 'INPUT_OUT_OF_SUPPORT', scientificAdmission: false, nativeAdmission: false });
  }
  return evaluateBasis(model, rawVector);
}
function evaluateBasis(model: Readonly<NumericalRbfModel>, scaled: readonly number[]): NumericalRbfResult {
  const abstain = (reason: string): NumericalRbfResult => freeze({ status: 'abstained' as const, reason, scientificAdmission: false as const, nativeAdmission: false as const });
  const basis = model.kernel.centres.map(center => gaussian(scaled, center, model.kernel.width)); let value = model.affine.intercept, correction = 0;
  for (const [index, item] of basis.entries()) { const difference = item - model.affine.means[index], normalized = difference / model.affine.scales[index];
    if (normalized === 0 && difference !== 0) return abstain('NUMERIC_UNDERFLOW');
    const product = model.affine.weights[index] * normalized;
    if (!Number.isFinite(product) || product === 0 && model.affine.weights[index] !== 0 && normalized !== 0) return abstain(!Number.isFinite(product) ? 'NUMERIC_OVERFLOW' : 'NUMERIC_UNDERFLOW');
    // Neumaier summation retains small terms lost when large, opposite terms cancel.
    // It improves summation of the computed f64 products, not the accuracy of the
    // Gaussian or normalization that produced them.
    const next = value + product;
    if (!Number.isFinite(next)) return abstain('AFFINE_NUMERIC_RANGE');
    const lost = Math.abs(value) >= Math.abs(product) ? (value - next) + product : (product - next) + value;
    correction += lost;
    if (!Number.isFinite(correction)) return abstain('AFFINE_NUMERIC_RANGE');
    value = next;
  }
  value += correction; if (!Number.isFinite(value)) return abstain('AFFINE_NUMERIC_RANGE');
  if (Math.abs(value) > rbfLimits.absolute || value < model.output.minimum || value > model.output.maximum) return abstain('OUTPUT_NUMERIC_OR_DECLARED_RANGE');
  return freeze({ status: 'evaluated' as const, value, basis, scientificAdmission: false as const, nativeAdmission: false as const });
}
