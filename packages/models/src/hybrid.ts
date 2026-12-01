import { inspectJson } from '../../contracts/src/json.ts';
import { freeze } from '../../imports/src/json.ts';

export const hybridFormat = 'linear-rbf-f64-v1' as const;
export const hybridSelection = 'train-only-target-blind-farthest-point-v1' as const;
export const hybridWidthRule = 'median-positive-training-pair-distance-v1' as const;
export const hybridLimits = Object.freeze({ dimensions: 128, landmarks: 128, bytes: 524288, scaled: 1e6, absolute: 1e100 });
export class HybridError extends Error {
  readonly code = 'HYBRID_NUMERICAL_REJECTED';
  readonly field: string;
  constructor(field: string) { super('Linear RBF numerical request rejected'); this.name = 'HybridError'; this.field = field; }
}
function reject(field: string): never { throw new HybridError(field); }
function inspect(raw: unknown, maxBytes: number = hybridLimits.bytes): void {
  inspectJson(raw, { maxBytes, maxDepth: 10, maxNodes: 25000, maxArrayLength: 256, maxProperties: 16 });
}
function object(raw: unknown, fields: readonly string[]): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) reject('CLOSED_FIELDS');
  const value = raw as Record<string, unknown>;
  if (Object.keys(value).some(key => !fields.includes(key)) || fields.some(key => !Object.hasOwn(value, key))) reject('CLOSED_FIELDS');
  return value;
}
function number(raw: unknown, bound: number = hybridLimits.absolute): asserts raw is number {
  if (typeof raw !== 'number' || !Number.isFinite(raw) || Math.abs(raw) > bound) reject('NUMERIC_RANGE');
}
function vector(raw: unknown, length: number, bound: number = hybridLimits.absolute): asserts raw is number[] {
  if (!Array.isArray(raw) || raw.length !== length) reject('VECTOR_SHAPE');
  for (const item of raw) number(item, bound);
}
export interface HybridModel {
  schemaVersion: 1; format: typeof hybridFormat;
  input: { dimensions: number; means: number[]; scales: number[]; supportBounds: [number, number][] };
  kernel: { centres: number[][]; width: number; selection: typeof hybridSelection; widthRule: typeof hybridWidthRule };
  affine: { weights: number[]; intercept: number };
  output: { unit: 'eV/atom'; minimum: number; maximum: number };
}
/** Closed coefficient data is numerical input, never a native admission receipt.
 * Gaussian definition verified against the primary scikit-learn rbf_kernel docs:
 * https://scikit-learn.org/stable/modules/generated/sklearn.metrics.pairwise.rbf_kernel.html
 * gamma=1/(2*width^2). The direct linear terms and Gaussian terms share one intercept.
 */
export function parseHybrid(raw: unknown): Readonly<HybridModel> {
  inspect(raw);
  const data = object(raw, ['schemaVersion', 'format', 'input', 'kernel', 'affine', 'output']);
  if (data.schemaVersion !== 1 || data.format !== hybridFormat) reject('MODEL_FORMAT');
  const input = object(data.input, ['dimensions', 'means', 'scales', 'supportBounds']);
  number(input.dimensions, hybridLimits.dimensions);
  if (!Number.isSafeInteger(input.dimensions) || input.dimensions < 1) reject('DIMENSIONS');
  vector(input.means, input.dimensions); vector(input.scales, input.dimensions);
  for (const scale of input.scales) if (scale < 1e-100 || scale > 1e100) reject('SCALE');
  if (!Array.isArray(input.supportBounds) || input.supportBounds.length !== input.dimensions) reject('SUPPORT_SHAPE');
  for (const [index, bound] of input.supportBounds.entries()) {
    vector(bound, 2);
    if (bound[0] > input.means[index] || bound[1] < input.means[index]) reject('SUPPORT_MEAN');
  }
  const kernel = object(data.kernel, ['centres', 'width', 'selection', 'widthRule']);
  number(kernel.width, 1e6);
  if (kernel.width < 1e-6 || kernel.selection !== hybridSelection || kernel.widthRule !== hybridWidthRule
      || !Array.isArray(kernel.centres) || kernel.centres.length > hybridLimits.landmarks) reject('KERNEL');
  if (!kernel.centres.length && kernel.width !== 1) reject('LINEAR_WIDTH');
  const seen = new Set<string>();
  for (const centre of kernel.centres) {
    vector(centre, input.dimensions, hybridLimits.scaled);
    const key = JSON.stringify(centre); if (seen.has(key)) reject('DUPLICATE_LANDMARK'); seen.add(key);
    for (const [i, coordinate] of centre.entries()) {
      const bound = input.supportBounds[i] as number[];
      if (coordinate < (bound[0] - input.means[i]) / input.scales[i]
          || coordinate > (bound[1] - input.means[i]) / input.scales[i]) reject('LANDMARK_OUT_OF_SUPPORT');
    }
  }
  const affine = object(data.affine, ['weights', 'intercept']);
  vector(affine.weights, input.dimensions + kernel.centres.length); number(affine.intercept);
  const output = object(data.output, ['unit', 'minimum', 'maximum']);
  number(output.minimum); number(output.maximum);
  if (output.unit !== 'eV/atom' || output.minimum > output.maximum) reject('OUTPUT');
  return freeze(JSON.parse(JSON.stringify(raw)) as HybridModel);
}
export type HybridResult = Readonly<
  { status: 'evaluated'; value: number; nativeAdmission: false; scientificAdmission: false }
  | { status: 'abstained'; reason: string; nativeAdmission: false; scientificAdmission: false }>;
function abstain(reason: string): HybridResult { return Object.freeze({ status: 'abstained', reason, nativeAdmission: false, scientificAdmission: false }); }
export function hybridWork(model: Readonly<HybridModel>): number {
  return model.input.dimensions + model.kernel.centres.length * (model.input.dimensions + 2);
}
export function evaluateHybrid(rawModel: unknown, rawVector: unknown): HybridResult {
  const model = parseHybrid(rawModel); inspect(rawVector, 8192); vector(rawVector, model.input.dimensions);
  const scaled: number[] = [];
  for (const [i, value] of rawVector.entries()) {
    if (value < model.input.supportBounds[i][0] || value > model.input.supportBounds[i][1]) return abstain('INPUT_OUT_OF_SUPPORT');
    const difference = value - model.input.means[i], z = difference / model.input.scales[i];
    if (!Number.isFinite(z) || Math.abs(z) > hybridLimits.scaled || z === 0 && difference !== 0) return abstain('NORMALIZATION_RANGE');
    scaled.push(z);
  }
  return evaluateBasis(model, scaled);
}
/** Native preprocessing may supply this exact frozen normalizer's coordinates.
 * This entry point grants no authority and does not normalize a second time. */
export function evaluateStandardizedHybrid(rawModel: unknown, rawVector: unknown): HybridResult {
  const model = parseHybrid(rawModel); inspect(rawVector, 8192); vector(rawVector, model.input.dimensions, hybridLimits.scaled);
  if (rawVector.some((value, i) => value < (model.input.supportBounds[i][0] - model.input.means[i]) / model.input.scales[i]
      || value > (model.input.supportBounds[i][1] - model.input.means[i]) / model.input.scales[i])) return abstain('INPUT_OUT_OF_SUPPORT');
  return evaluateBasis(model, rawVector);
}
function evaluateBasis(model: Readonly<HybridModel>, z: readonly number[]): HybridResult {
  let result = model.affine.intercept;
  const add = (basis: number, weight: number): boolean => {
    const product = basis * weight;
    if (!Number.isFinite(product) || product === 0 && basis !== 0 && weight !== 0) return false;
    result += product; return Number.isFinite(result);
  };
  for (const [i, value] of z.entries()) if (!add(value, model.affine.weights[i])) return abstain('AFFINE_NUMERIC_RANGE');
  for (const [k, centre] of model.kernel.centres.entries()) {
    let squared = 0; for (let i = 0; i < z.length; i++) { const delta = z[i] - centre[i]; squared += delta * delta; }
    // Rounded Gaussian underflow is legal basis zero, not a measured physical zero.
    const basis = Math.exp(-squared / (2 * model.kernel.width * model.kernel.width));
    if (!add(basis, model.affine.weights[z.length + k])) return abstain('AFFINE_NUMERIC_RANGE');
  }
  if (Math.abs(result) > hybridLimits.absolute || result < model.output.minimum || result > model.output.maximum) return abstain('OUTPUT_NUMERIC_OR_DECLARED_RANGE');
  return Object.freeze({ status: 'evaluated', value: result, nativeAdmission: false, scientificAdmission: false });
}
