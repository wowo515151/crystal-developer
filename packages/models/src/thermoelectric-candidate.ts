import { modelData, tableData, type AdmittedModel, type AdmittedTable } from './admission.ts';
import { evaluateModel } from './coefficients.ts';
import { prepareHypotheticalFeatures } from './features.ts';
import { knownModelContext, reject } from './manifest.ts';
import type { CompositionDescriptorProfile } from './composition-descriptors.ts';
import { ownedCatalogueContracts } from '../../projects/src/owned-project-contracts.ts';
import { RationalArithmetic } from '../../core/src/rational.ts';
import { scalarPowerFactor, scalarZT } from '../../thermoelectric/src/scalar.ts';

export interface ThermoelectricModelBinding {
  readonly model: AdmittedModel;
  readonly table?: AdmittedTable;
  readonly compositionDescriptorProfile?: CompositionDescriptorProfile;
}
export interface ThermoelectricBinding {
  readonly models: readonly ThermoelectricModelBinding[];
  readonly conditions: Record<string, number>;
  readonly context: Record<string, string>;
}
const units = {
  seebeck: 'V/K', electrical_conductivity: 'S/m', kappa_total: 'W/(m*K)',
  kappa_e: 'W/(m*K)', kappa_l: 'W/(m*K)',
} as const;
type Role = keyof typeof units;
const roles = Object.keys(units) as Role[];
const unknown = (reason: string) => ({ status: 'unknown' as const, value: null, reason });
type Derived = ReturnType<typeof unknown> | { status: 'conditional'; value: number; unit: string };

/** Native model predictions on a single hypothetical candidate. No source curve,
 * specimen identity, measurement or physical admission is created here.
 */
export async function assessThermoelectricCandidate(binding: ThermoelectricBinding, input: {
  composition: unknown; phase: unknown; structure: unknown; conditions: Record<string, number>; context: Record<string, string>;
}, inputSHA256: string) {
  if (!Array.isArray(binding.models) || !binding.models.length || binding.models.length > 4) reject('thermoelectric.models');
  const temperatureK = Number.isFinite(input.conditions.temperatureK) ? input.conditions.temperatureK : null;
  const context = input.context;
  const required = ['form', 'direction', 'tensorConvention', 'carrierType', 'dopingModel',
    'electricalBoundary', 'relaxationTimeModel', 'measurementMethod'];
  const contextOK = required.every(key => knownModelContext(key, context[key])) &&
    ['n', 'p', 'intrinsic', 'mixed'].includes(context.carrierType) && context.electricalBoundary === 'open-circuit' &&
    temperatureK !== null && temperatureK > 0 && temperatureK <= 10000;
  const models = [];
  const heads = new Map<Role, { value: number | null; reason: string | null; modelSHA256: string; outputId: string }[]>();
  for (const role of roles) heads.set(role, []);
  const seen = new Set<string>();
  for (const item of binding.models) {
    const data = modelData(item.model);
    tableData(item.model, item.table);
    if (seen.has(item.model.sha256)) reject('thermoelectric.duplicateModel');
    seen.add(item.model.sha256);
    const features = await prepareHypotheticalFeatures(item.model, input, {
      contracts: ownedCatalogueContracts, arithmetic: new RationalArithmetic(),
      compositionDescriptorProfile: item.compositionDescriptorProfile,
    }, item.table);
    const rights = data.manifest.rights;
    const provenance = {
      modelId: item.model.id, modelVersion: item.model.version, modelSHA256: item.model.sha256,
      tableSHA256: item.table?.sha256 ?? null, compositionProfileSHA256: item.compositionDescriptorProfile?.sha256 ?? null,
      scope: item.model.scope, coefficientsSHA256: data.manifest.coefficients.sha256,
      validationReceiptSHA256: data.manifest.validationReceiptSHA256, rights,
      datasets: data.manifest.training.datasets.map(d => ({ sha256: d.sha256, rightsSHA256: d.rightsSHA256 })),
      features: JSON.parse(JSON.stringify(features)) as typeof features,
      predictionSHA256: null as string | null, predictionAbstention: null as readonly string[] | null, outputs: [] as {
        id: string; metric: string; unit: string; methodId: string; methodVersion: string; target: string;
        uncertainty: unknown; status: 'conditional' | 'abstain'; value: number | null; reason: string | null;
      }[],
    };
    models.push(provenance);
    if (features.status !== 'prepared') continue;
    if (features.inputSHA256 !== inputSHA256) reject('thermoelectric.input', 'INTEGRITY_MISMATCH');
    const prediction = (await evaluateModel(item.model, [features]))[0];
    if (prediction.status !== 'predicted') { provenance.predictionAbstention = prediction.reasons; continue; }
    if (prediction.modelSHA256 !== item.model.sha256 || prediction.inputSHA256 !== inputSHA256 ||
        prediction.vectorSHA256 !== features.vectorSHA256 || prediction.contextSHA256 !== features.contextSHA256 ||
        prediction.scope !== item.model.scope || prediction.subject.id !== features.subject.id)
      reject('thermoelectric.prediction', 'INTEGRITY_MISMATCH');
    provenance.predictionSHA256 = prediction.outputSHA256;
    for (const output of prediction.outputs) {
      const role = roles.find(role => role === output.metric);
      if (!role) continue;
      const reason = !contextOK ? 'TRANSPORT_CONTEXT_UNRESOLVED' :
        output.unit !== units[role] ? 'TRANSPORT_UNIT_MISMATCH' :
        item.model.scope !== 'independently-observed' ? 'SYNTHETIC_OR_UNQUALIFIED_MODEL' :
        [rights.data, rights.coefficients, rights.descriptors, rights.references].some(v => v !== 'permitted') ? 'MODEL_RIGHTS_UNRESOLVED' : null;
      const value = reason ? null : output.value;
      provenance.outputs.push({ id: output.id, metric: output.metric, unit: output.unit, methodId: output.methodId,
        methodVersion: output.methodVersion, target: output.target, uncertainty: output.uncertainty,
        status: reason ? 'abstain' : 'conditional', value, reason });
      heads.get(role)!.push({ value, reason, modelSHA256: item.model.sha256, outputId: output.id });
    }
  }
  const get = (role: Role) => {
    const values = heads.get(role)!;
    return values.length === 1 ? values[0] : null;
  };
  const s = get('seebeck'), sigma = get('electrical_conductivity');
  let powerFactor: Derived =
    unknown('MATCHED_SEEBECK_AND_CONDUCTIVITY_REQUIRED');
  let zt: Derived = unknown('TOTAL_OR_BOTH_KAPPA_COMPONENTS_REQUIRED');
  if (s?.value != null && sigma?.value != null && sigma.value >= 0) {
    const pf = scalarPowerFactor(s.value, sigma.value);
    if (pf === null) powerFactor = unknown('NUMERICAL_RANGE');
    else {
      powerFactor = { status: 'conditional', value: pf, unit: 'W/(m*K^2)' };
      const total = get('kappa_total'), electronic = get('kappa_e'), lattice = get('kappa_l');
      const totalPresent = heads.get('kappa_total')!.length > 0;
      const componentsPresent = heads.get('kappa_e')!.length > 0 || heads.get('kappa_l')!.length > 0;
      if (totalPresent && componentsPresent) zt = unknown('AMBIGUOUS_TOTAL_AND_COMPONENTS');
      else {
        const kappa = totalPresent ? total?.value : electronic?.value != null && lattice?.value != null ? electronic.value + lattice.value : null;
        if (kappa != null && temperatureK !== null && contextOK) {
          const value = scalarZT(pf, temperatureK, kappa);
          zt = value === null ? unknown('POSITIVE_TOTAL_KAPPA_OR_NUMERICAL_RANGE_REQUIRED') :
            { status: 'conditional', value, unit: '1' };
        }
      }
    }
  } else zt = unknown('MATCHED_SEEBECK_AND_CONDUCTIVITY_REQUIRED');
  return { method: 'candidate-bound-native-thermoelectric@1', inputSHA256, temperatureK, conditions: input.conditions, context, models, powerFactor, zt,
    uncertainty: { kind: 'unknown', reason: 'NO_UNCERTAINTY_PROPAGATION_MODEL' },
    scientificAdmission: false, measurementStatus: 'not-a-measured-derived-property',
    deviceEfficiency: 'not-assessed' };
}
