import { canonical, digest, obj, reject, type AnyModelManifest } from './manifest.ts';
import { parseRbf, rbfLimits, RbfError, type NumericalRbfModel } from './rbf.ts';

export const nativeRbfFormat = 'rbf-landmark-native-f64-v1' as const;
export interface NativeRbfCoefficients {
  schemaVersion: 1; format: typeof nativeRbfFormat; featuresSHA256: string; outputIds: [string];
  sourceModelSHA256: string; model: NumericalRbfModel;
  // These fields are never serialized; they keep old read-only coefficient inspection typed.
  weights?: never; intercepts?: never;
}
/** The numerical model remains an unassigned-vector artifact. Only an exactly reviewed
 * native manifest/receipt binds its coordinates and scalar output to descriptor/target units.
 * Standardization and Gaussian definitions verified against primary documentation:
 * https://scikit-learn.org/stable/modules/generated/sklearn.preprocessing.StandardScaler.html
 * https://scikit-learn.org/stable/modules/generated/sklearn.metrics.pairwise.rbf_kernel.html
 */
export function parseNativeRbf(raw: unknown, manifest: Readonly<AnyModelManifest>): Readonly<NativeRbfCoefficients> {
  const data = obj(raw, ['schemaVersion', 'format', 'featuresSHA256', 'outputIds', 'sourceModelSHA256', 'model']);
  if (data.schemaVersion !== 1 || data.format !== nativeRbfFormat || manifest.format !== nativeRbfFormat
      || data.featuresSHA256 !== manifest.features.sha256 || canonical(data.outputIds) !== canonical(manifest.outputs.map(output => output.id))) reject('coefficients.rbfBinding');
  digest(data.sourceModelSHA256);
  let model: Readonly<NumericalRbfModel>;
  try { model = parseRbf(data.model); } catch (error) { if (error instanceof RbfError) reject('coefficients.rbf.' + error.field); throw error; }
  if (manifest.outputs.length !== 1 || manifest.features.specs.length > rbfLimits.dimensions
      || model.input.dimensions !== manifest.features.specs.length
      || canonical(model.input.means) !== canonical(manifest.features.means)
      || canonical(model.input.scales) !== canonical(manifest.features.scales)
      || canonical(model.input.supportBounds) !== canonical(manifest.domain.featureBounds)
      || model.output.minimum !== manifest.outputs[0].bounds.min || model.output.maximum !== manifest.outputs[0].bounds.max) reject('coefficients.rbfShapeNormalizerSupport');
  return Object.freeze({ schemaVersion: 1, format: nativeRbfFormat, featuresSHA256: data.featuresSHA256 as string,
    outputIds: Object.freeze([manifest.outputs[0].id]) as unknown as [string], sourceModelSHA256: data.sourceModelSHA256 as string, model });
}
export function isNativeRbf(value: unknown): value is Readonly<NativeRbfCoefficients> {
  return !!value && typeof value === 'object' && 'format' in value && value.format === nativeRbfFormat;
}
/** Scalar distance components plus basis standardization and weighted accumulation terms. */
export function nativeRbfWork(model: Readonly<NumericalRbfModel>): number { return model.kernel.centres.length * (model.input.dimensions + 2); }
