import { modelData, tableData } from './admission.ts';
import { prepareHypotheticalFeatures } from './features.ts';
import { evaluateModel } from './coefficients.ts';
import { reject, STATIC_TREATMENT } from './manifest.ts';
import { ownedCatalogueContracts } from '../../projects/src/owned-project-contracts.ts';
import { RationalArithmetic } from '../../core/src/rational.ts';
import { ceramicStaticTreatment, deriveIsotropicElasticity, type CeramicContext, type HashText } from '../../ceramics/src/elastic.ts';
import type { ThermoelectricModelBinding } from './thermoelectric-candidate.ts';
import { canonical } from '../../imports/src/json.ts';

export interface CeramicBinding {
  readonly models: readonly (ThermoelectricModelBinding & { readonly densityAveraging?: 'not-applicable' })[];
  readonly conditions: Record<string, number>;
  readonly context: Record<string, string>;
}
/** Direct predicted density and matched elastic heads only. No unrelaxed-volume
 * conversion, specimen identity, strength, porosity or manufacturing inference.
 */
export async function assessCeramicCandidate(binding: CeramicBinding, input: {
  composition: unknown; phase: unknown; structure: unknown; conditions: Record<string, number>; context: Record<string, string>;
}, inputSHA256: string, hash: HashText) {
  if (!Array.isArray(binding.models) || !binding.models.length || binding.models.length > 4) reject('ceramic.models');
  const models = [];
  const heads = new Map<string, unknown[]>();
  for (const item of binding.models) {
    const data = modelData(item.model); tableData(item.model, item.table);
    if (item.densityAveraging !== undefined && (item.densityAveraging !== 'not-applicable' ||
        !data.manifest.outputs.every(output => output.metric === 'density'))) reject('ceramic.densityAveraging');
    const effective = item.densityAveraging ? { ...input, context: { ...input.context, averaging: item.densityAveraging } } : input;
    // Hash the actual canonical input, including the explicit density-only averaging.
    const inputHash = item.densityAveraging ? await hash(canonical(effective)) : inputSHA256;
    const features = await prepareHypotheticalFeatures(item.model, effective, {
      contracts: ownedCatalogueContracts, arithmetic: new RationalArithmetic(),
      compositionDescriptorProfile: item.compositionDescriptorProfile,
    }, item.table);
    const record = { modelSHA256: item.model.sha256, scope: item.model.scope, tableSHA256: item.table?.sha256 ?? null,
      profileSHA256: item.compositionDescriptorProfile?.sha256 ?? null, coefficientsSHA256: data.manifest.coefficients.sha256,
      validationReceiptSHA256: data.manifest.validationReceiptSHA256, rights: data.manifest.rights,
      effectiveInputSHA256: inputHash, densityAveraging: item.densityAveraging ?? null,
      features: JSON.parse(JSON.stringify(features)) as typeof features, predictionSHA256: null as string | null,
      abstention: null as readonly string[] | null, outputs: [] as { id: string; metric: string; unit: string; methodId: string;
        methodVersion: string; context: CeramicContext; uncertainty: unknown; status: 'conditional' | 'abstain'; reason: string | null; value: number | null }[] };
    models.push(record);
    if (features.status !== 'prepared') { record.abstention = features.reasons; continue; }
    if (features.inputSHA256 !== inputHash) reject('ceramic.input', 'INTEGRITY_MISMATCH');
    const prediction = (await evaluateModel(item.model, [features]))[0];
    if (prediction.status !== 'predicted') { record.abstention = prediction.reasons; continue; }
    if (prediction.modelSHA256 !== item.model.sha256 || prediction.inputSHA256 !== inputHash ||
        prediction.vectorSHA256 !== features.vectorSHA256 || prediction.contextSHA256 !== features.contextSHA256 ||
        prediction.scope !== item.model.scope || prediction.subject.id !== features.subject.id) reject('ceramic.prediction', 'INTEGRITY_MISMATCH');
    record.predictionSHA256 = prediction.outputSHA256;
    for (const output of prediction.outputs) {
      const unit = output.metric === 'bulk_modulus' || output.metric === 'shear_modulus' ? 'Pa' : output.metric === 'density' ? 'kg/m3' : null;
      if (!unit) continue;
      const rights = data.manifest.rights, ctx = effective.context, temperature = effective.conditions.temperatureK;
      const averaging = ['isotropic', 'voigt', 'reuss', 'hill', 'not-applicable'].includes(ctx.averaging) ? ctx.averaging as CeramicContext['averaging'] : null;
      const temperatureBound = data.manifest.domain.conditionBounds.temperatureK;
      const thermodynamic = ctx.thermodynamicTreatment === STATIC_TREATMENT && temperature === undefined ? { kind: ceramicStaticTreatment } as const :
        ctx.thermodynamicTreatment === undefined && temperatureBound && Number.isFinite(temperature) &&
          temperature >= temperatureBound.min && temperature <= temperatureBound.max && temperature > 0 && temperature <= 1e5 ?
          { kind: 'temperature-dependent', temperatureK: temperature } as const : null;
      const context: CeramicContext = { subject: features.subject, method: { id: output.methodId, version: output.methodVersion },
        thermodynamic, form: ctx.form ?? null, averaging };
      const reason = item.model.scope !== 'independently-observed' ? 'SYNTHETIC_OR_UNQUALIFIED_MODEL' :
        [rights.data, rights.coefficients, rights.descriptors, rights.references].some(v => v !== 'permitted') ? 'MODEL_RIGHTS_UNRESOLVED' :
        output.unit !== unit || !context.form || !averaging || !thermodynamic ? 'CERAMIC_CONTEXT_OR_UNIT_UNRESOLVED' : null;
      const value = reason ? null : output.value;
      record.outputs.push({ id: output.id, metric: output.metric, unit: output.unit, methodId: output.methodId,
        methodVersion: output.methodVersion, context, uncertainty: output.uncertainty, status: reason ? 'abstain' : 'conditional', reason, value });
      const role = output.metric === 'bulk_modulus' ? 'bulk' : output.metric === 'shear_modulus' ? 'shear' : 'density';
      const terms = heads.get(role) ?? [];
      terms.push(value === null ? null : { id: 'prediction:' + prediction.outputSHA256 + ':' + role, version: output.methodVersion, status: 'known', value, unit,
        context, provenance: { origin: 'declared-model', sourceId: item.model.id, sourceVersion: item.model.version, sourceSHA256: item.model.sha256 },
        uncertainty: { kind: 'unknown' } });
      heads.set(role, terms);
    }
  }
  const term = (role: string) => { const values = heads.get(role); return values?.length === 1 ? values[0] : null; };
  const elasticity = await deriveIsotropicElasticity({ schemaVersion: 1, bulk: term('bulk'), shear: term('shear'), density: term('density') }, hash);
  return { method: 'candidate-bound-native-ceramic@1', inputSHA256, conditions: input.conditions, context: input.context, models, elasticity,
    densityRoute: 'DIRECT_PREDICTION_ONLY_NO_EQUILIBRIUM_VOLUME_INFERENCE', scientificAdmission: false,
    uncertainty: 'UNKNOWN_UNPROPAGATED', strength: 'not-assessed', manufacturing: 'not-assessed' };
}
