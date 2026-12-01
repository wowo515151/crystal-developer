import { modelData, predictionValidationScope, type AdmittedModel, type PredictionValidationScopeV2 } from './admission.ts';
import { abstain, featuresData, type Abstention, type NativeFeatures } from './features.ts';
import { canonical, digest, freeze, integer, modelLimits, obj, reject, type ModelOutput, type ModelOutputV2 } from './manifest.ts';
export interface NativePrediction {
  readonly status: 'predicted'; readonly scope: AdmittedModel['scope']; readonly modelSHA256: string; readonly coefficientSHA256: string; readonly featuresSHA256: string; readonly inputSHA256: string; readonly vectorSHA256: string; readonly contextSHA256: string; readonly outputSHA256: string;
  readonly validationScope?: Readonly<PredictionValidationScopeV2>;
  readonly warnings: readonly string[]; readonly geometry: NativeFeatures['geometry']; readonly subject: NativeFeatures['subject']; readonly conditions: NativeFeatures['conditions']; readonly context: NativeFeatures['context']; readonly outputs: readonly { readonly id: string; readonly metric: string; readonly value: number; readonly unit: string; readonly target: string; readonly methodId: string; readonly methodVersion: string; readonly uncertainty: ModelOutput['uncertainty'] | ModelOutputV2['uncertainty'] }[];
}
/** Fixed-order binary64 affine prediction, not a catalogue lookup or expression interpreter.
 * Verified against the coefficient/intercept definition in primary scikit-learn documentation:
 * https://scikit-learn.org/stable/modules/generated/sklearn.linear_model.LinearRegression.html
 * This bounded synchronous kernel does not claim to move CPU work off the main thread.
 */
export async function evaluateAffine(model: AdmittedModel, batch: readonly NativeFeatures[], options: { maxWork?: number; signal?: AbortSignal } = {}): Promise<readonly (NativePrediction | Abstention)[]> {
  obj(options, ['maxWork', 'signal'], ['maxWork', 'signal']); const native = modelData(model), manifest = native.manifest;
  if (!Array.isArray(batch) || batch.length < 1 || batch.length > manifest.maxBatch || batch.length > modelLimits.batch) reject('batch', 'RESOURCE_LIMIT');
  const maxWork = options.maxWork ?? manifest.maxWork; integer(maxWork, 1, manifest.maxWork); const requiredWork = batch.length * manifest.features.specs.length * manifest.outputs.length;
  if (requiredWork > maxWork) reject('work', 'RESOURCE_LIMIT'); const vectors = batch.map(token => featuresData(model, token).values), results: (NativePrediction | Abstention)[] = [];
  for (const [index, values] of vectors.entries()) {
    if (options.signal?.aborted) { results.push(abstain('CANCELLED')); continue; }
    const outputs: NativePrediction['outputs'][number][] = []; let failed = false;
    for (const [i, output] of manifest.outputs.entries()) {
      let value = native.coefficients.intercepts[i];
      for (let j = 0; j < values.length; j++) { value += native.coefficients.weights[i][j] * values[j]; if (!Number.isFinite(value)) break; }
      if (!Number.isFinite(value) || value < output.bounds.min || value > output.bounds.max) { failed = true; break; }
      if ((output.uncertainty.kind === 'empirical-interval' || output.uncertainty.kind === 'empirical-interval-v2') && (!Number.isFinite(value - output.uncertainty.minus) || !Number.isFinite(value + output.uncertainty.plus))) { failed = true; break; }
      outputs.push(freeze({ id: output.id, metric: output.metric, value, unit: output.unit, target: output.target, methodId: output.methodId, methodVersion: output.methodVersion, uncertainty: output.uncertainty }));
    }
    if (failed) { results.push(abstain('PREDICTION_NUMERIC_OR_PHYSICAL_RANGE')); continue; }
    const input = batch[index], validationScope = predictionValidationScope(model), validation = validationScope ? { validationScope } : {};
    const outputSHA256 = await native.hash(canonical({ modelSHA256: model.sha256, inputSHA256: input.inputSHA256, vectorSHA256: input.vectorSHA256, contextSHA256: input.contextSHA256, outputs, ...validation })); digest(outputSHA256);
    if (options.signal?.aborted) { results.push(abstain('CANCELLED')); continue; }
    results.push(freeze({ status: 'predicted', scope: model.scope, modelSHA256: model.sha256, coefficientSHA256: manifest.coefficients.sha256, featuresSHA256: manifest.features.sha256, inputSHA256: input.inputSHA256, vectorSHA256: input.vectorSHA256, contextSHA256: input.contextSHA256, outputSHA256, warnings: input.warnings, geometry: input.geometry, subject: input.subject, conditions: input.conditions, context: input.context, outputs, ...validation }));
  }
  return freeze(results);
}
