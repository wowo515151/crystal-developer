import { normalizeComposition, type CompositionContracts } from '../../core/src/composition.ts';
import { validatePhase, validateStructure, type StructureContracts } from '../../core/src/structures.ts';
import type { RationalArithmetic } from '../../core/src/rational.ts';
import { modelData, tableData, type AdmittedModel, type AdmittedTable } from './admission.ts';
import { bounded, canonical, clone, conditions, contextKeys, digest, finite, freeze, identifier, knownModelContext, obj, reject, STATIC_TREATMENT, txt, type Condition, type ContextKey } from './manifest.ts';
import { nativeRbfFormat } from './native-rbf.ts';
import { rbfLimits } from './rbf.ts';
import { compositionDescriptorNames, compositionDescriptorValues, prepareCompositionDescriptors, type CompositionDescriptorProfile } from './composition-descriptors.ts';
export interface Abstention { readonly status: 'abstained'; readonly reasons: readonly string[] }
export interface NativeFeatures { readonly status: 'prepared'; readonly modelSHA256: string; readonly inputSHA256: string; readonly vectorSHA256: string; readonly contextSHA256: string; readonly warnings: readonly string[]; readonly geometry: 'not_used' | 'hypothetical_unrelaxed'; readonly subject: { readonly kind: 'composition' | 'structure'; readonly id: string; readonly compositionId: string; readonly phaseId: string | null; readonly structureId: string | null }; readonly conditions: Readonly<Partial<Record<Condition, number>>>; readonly context: Readonly<Partial<Record<ContextKey, string>>> }
interface FeatureData { readonly model: AdmittedModel; readonly values: readonly number[] }
const issued = new WeakMap<object, FeatureData>();
export function featuresData(model: AdmittedModel, token: NativeFeatures): FeatureData { const data = token && issued.get(token); if (!data || data.model !== model) reject('native.features', 'MODEL_NOT_ADMITTED'); return data; }
export function abstain(...reasons: string[]): Abstention { return freeze({ status: 'abstained', reasons }); }
/** Novel hypothetical inputs only. No caller-supplied relaxed/experimental status is accepted.
 * Atomic descriptors use exact approved tables or the fixed native composition profile;
 * none are invented or fetched here. Profiles are native capabilities, never wire flags.
 * Scaling uses training-only frozen statistics; verification references: scikit-learn common_pitfalls,
 * https://scikit-learn.org/stable/modules/generated/sklearn.preprocessing.StandardScaler.html
 */
export async function prepareHypotheticalFeatures(model: AdmittedModel, raw: unknown, services: { contracts: CompositionContracts & StructureContracts; arithmetic: RationalArithmetic; compositionDescriptorProfile?: CompositionDescriptorProfile }, table?: AdmittedTable): Promise<NativeFeatures | Abstention> {
  bounded(raw, 524288); const captured = clone(raw), data = obj(captured, ['composition', 'phase', 'structure', 'prototypeId', 'conditions', 'context'], ['phase', 'structure', 'prototypeId']), native = modelData(model), manifest = native.manifest;
  const composition = normalizeComposition(data.composition, services.contracts, services.arithmetic), numeric = obj(data.conditions, conditions, conditions), context = obj(data.context, contextKeys, contextKeys);
  for (const [key, value] of Object.entries(numeric)) { finite(value); if (key !== 'biasV' && value < 0) reject('condition.physicalRange'); }
  for (const value of Object.values(context)) txt(value, 'context', 256);
  if (Object.entries(context).some(([key, value]) => !knownModelContext(key, value as string))) return abstain('CONTEXT_UNRESOLVED');
  const isStatic = manifest.domain.context.thermodynamicTreatment === STATIC_TREATMENT;
  if (isStatic && Object.hasOwn(numeric, 'temperatureK')) return abstain('STATIC_TEMPERATURE_UNSUPPORTED');
  if (Object.keys(numeric).some(key => !Object.hasOwn(manifest.domain.conditionBounds, key))) return abstain('CONDITION_UNDECLARED');
  if (Object.keys(context).some(key => !Object.hasOwn(manifest.domain.context, key))) return abstain('CONTEXT_UNDECLARED');
  if (composition.basisStatus !== 'exact') return abstain('COMPOSITION_BASIS_UNRESOLVED');
  if (composition.elements.some(item => !manifest.domain.elements.includes(item.element))) return abstain('CHEMISTRY_OUT_OF_DOMAIN');
  const constraints = manifest.domain.compositionConstraints;
  if (constraints) {
    // Native normalization already rejects unknown/duplicate elements and nonpositive amounts.
    // Count those actual positive entries, never formula labels or inferred zero species.
    if (constraints.requiredElements.some(element => !composition.elements.some(item => item.element === element))) return abstain('COMPOSITION_REQUIRED_ELEMENT_MISSING');
    if (composition.elements.length < constraints.minimumElements || composition.elements.length > constraints.maximumElements) return abstain('COMPOSITION_CARDINALITY_OUT_OF_DOMAIN');
  }
  const usesTableFeatures = manifest.features.specs.some(spec => ['element_mean', 'element_min', 'element_max'].includes(spec.kind));
  // The verified composition profile owns its bounded exact ratio projection. Do
  // not first sum it through the narrower table/structure rational accumulator.
  const needsTotal = manifest.features.compositionProfileSHA256 === undefined || usesTableFeatures || data.structure !== undefined || data.phase !== undefined || manifest.domain.subject === 'structure';
  let total = services.arithmetic.signed('0'); if (needsTotal) for (const item of composition.elements) total = services.arithmetic.add(total, services.arithmetic.positive(item.amount));
  if (data.prototypeId !== undefined) identifier(data.prototypeId);
  if (manifest.domain.prototypeIds.length && (typeof data.prototypeId !== 'string' || !manifest.domain.prototypeIds.includes(data.prototypeId))) return abstain('PROTOTYPE_OUT_OF_DOMAIN');
  for (const [key, bound] of Object.entries(manifest.domain.conditionBounds)) { const value = numeric[key]; if (typeof value !== 'number') return abstain('CONDITION_MISSING'); if (value < bound!.min || value > bound!.max) return abstain('CONDITION_OUT_OF_DOMAIN'); }
  for (const [key, expected] of Object.entries(manifest.domain.context)) if (context[key] !== expected) return abstain('CONTEXT_INCOMPATIBLE_OR_MISSING');
  let volume: number | undefined, subjectId = composition.id, phaseId: string | null = null, structureId: string | null = null;
  const geometry = manifest.domain.subject === 'composition' ? 'not_used' : 'hypothetical_unrelaxed';
  if (!manifest.domain.geometry.includes(geometry)) return abstain('GEOMETRY_STATUS_UNSUPPORTED');
  if (data.structure !== undefined || data.phase !== undefined || manifest.domain.subject === 'structure') {
    if (data.structure === undefined || data.phase === undefined) return abstain('STRUCTURE_PHASE_MISSING');
    const phase = validatePhase(data.phase, services.contracts), structure = validateStructure(data.structure, services.contracts);
    if (phase.compositionId !== composition.id || structure.structure.phaseId !== phase.id) return abstain('STRUCTURE_COMPOSITION_BINDING_MISMATCH');
    phaseId = phase.id; structureId = structure.structure.id;
    if (structure.structure.periodic.some(periodic => !periodic)) return abstain('NONPERIODIC_GEOMETRY_UNSUPPORTED');
    // Integer site counts require exactly one species at exactly unit occupancy. No rounding.
    if (!structure.ordered || structure.structure.sites.some(site => site.species.length !== 1 || site.species[0].occupancy !== 1)) return abstain('UNSUPPORTED_DISORDER');
    const counts = new Map<string, number>(); for (const site of structure.structure.sites) { const element = site.species[0].element; counts.set(element, (counts.get(element) ?? 0) + 1); }
    if (counts.size !== composition.elements.length) return abstain('STRUCTURE_STOICHIOMETRY_MISMATCH');
    const siteTotal = services.arithmetic.positive(String(structure.structure.sites.length));
    // Compare count_e / totalSites == amount_e / totalAmount by exact cross-products.
    // Formula-unit scaling and ordered supercell multiplicity do not change the elemental ratio.
    for (const item of composition.elements) {
      const count = counts.get(item.element); if (count === undefined) return abstain('STRUCTURE_STOICHIOMETRY_MISMATCH');
      const left = services.arithmetic.mul(services.arithmetic.positive(String(count)), total), right = services.arithmetic.mul(services.arithmetic.positive(item.amount), siteTotal);
      if (!services.arithmetic.isZero(services.arithmetic.sub(left, right))) return abstain('STRUCTURE_STOICHIOMETRY_MISMATCH');
    }
    volume = structure.volumeAngstrom3; if (manifest.domain.subject === 'structure') subjectId = structure.structure.id;
  }
  // A matching caller label is not a verified prototype classification. V1 has no classifier binding.
  if (manifest.domain.prototypeIds.length) return abstain('PROTOTYPE_CLASSIFICATION_REQUIRED');
  const descriptors = tableData(model, table);
  let compositionValues: readonly number[] | undefined;
  if (manifest.features.compositionProfileSHA256 !== undefined) {
    // Both closed labels declare exact atom counts. The second is the existing
    // native ordered-site generator's basis; retain its original input/history.
    if (!['atom-count-ratio', 'fully expanded ordered cell site counts'].includes(composition.basis)) return abstain('COMPOSITION_DESCRIPTOR_BASIS_UNSUPPORTED');
    const profile = services.compositionDescriptorProfile; if (!profile) return abstain('COMPOSITION_DESCRIPTOR_PROFILE_REQUIRED');
    // Full Composition/provenance and exact amounts were validated/normalized above.
    // Pass only its closed ratio projection to the unchanged verified descriptor implementation.
    compositionValues = compositionDescriptorValues(profile, prepareCompositionDescriptors(profile, { basis: 'atom-count-ratio', basisStatus: composition.basisStatus, elements: composition.elements }));
    if (profile.sha256 !== manifest.features.compositionProfileSHA256) reject('native.compositionDescriptorProfile', 'MODEL_NOT_ADMITTED');
  }
  const fractions = usesTableFeatures ? composition.elements.map(item => { const parts = services.arithmetic.text(services.arithmetic.div(services.arithmetic.positive(item.amount), total)).split('/'); return Number(parts[0]) / Number(parts[1] ?? '1'); }) : [];
  const values: number[] = [];
  for (const [index, spec] of manifest.features.specs.entries()) {
    let value: number;
    if (spec.kind === 'condition') { const condition = numeric[spec.field]; if (typeof condition !== 'number') return abstain('FEATURE_MISSING'); value = condition; }
    else if (spec.kind === 'cell_volume') { if (volume === undefined) return abstain('FEATURE_MISSING'); value = volume; }
    else if (spec.kind === 'composition_descriptor') { if (!compositionValues) return abstain('COMPOSITION_DESCRIPTOR_PROFILE_REQUIRED'); value = compositionValues[compositionDescriptorNames.indexOf(spec.field)]; }
    else {
      if (!descriptors) return abstain('FEATURE_TABLE_MISSING'); const field = descriptors.fields.findIndex(field => field.id === spec.field && field.unit === spec.unit); if (field < 0) return abstain('FEATURE_UNIT_OR_FIELD_MISSING');
      const entries: number[] = []; for (const item of composition.elements) { const row = descriptors.elements.find(row => row.element === item.element); if (!row) return abstain('FEATURE_ELEMENT_MISSING'); entries.push(row.values[field]); }
      value = spec.kind === 'element_mean' ? entries.reduce((sum, value, i) => sum + value * fractions[i], 0) : spec.kind === 'element_min' ? Math.min(...entries) : Math.max(...entries);
    }
    const bound = manifest.domain.featureBounds[index]; if (!Number.isFinite(value)) return abstain('FEATURE_NUMERIC_RANGE'); if (value < bound.min || value > bound.max) return abstain('FEATURE_OUT_OF_DOMAIN');
    const difference = value - manifest.features.means[index], scaled = difference / manifest.features.scales[index]; if (!Number.isFinite(scaled)) return abstain('FEATURE_NUMERIC_RANGE');
    if (manifest.format === nativeRbfFormat && (Math.abs(value) > rbfLimits.absolute || Math.abs(scaled) > rbfLimits.scaled || scaled === 0 && difference !== 0)) return abstain('FEATURE_NUMERIC_RANGE');
    values.push(scaled);
  }
  const warnings = manifest.domain.subject === 'composition' ? ['COMPOSITION_ONLY_NO_POLYMORPH_OR_MICROSTRUCTURE_RESOLUTION'] : ['HYPOTHETICAL_UNRELAXED_GEOMETRY_NOT_EQUILIBRIUM'];
  if (isStatic) warnings.push('STATIC_COMPUTED_TARGET_NO_TEMPERATURE_TRANSFER');
  const inputSHA256 = await native.hash(canonical(captured)), vectorSHA256 = await native.hash(canonical(values)), contextSHA256 = await native.hash(canonical({ conditions: numeric, context })); for (const h of [inputSHA256, vectorSHA256, contextSHA256]) digest(h);
  const token: NativeFeatures = freeze({ status: 'prepared', modelSHA256: model.sha256, inputSHA256, vectorSHA256, contextSHA256, warnings, geometry,
    subject: { kind: manifest.domain.subject, id: subjectId, compositionId: composition.id, phaseId, structureId },
    conditions: numeric as Partial<Record<Condition, number>>, context: context as Partial<Record<ContextKey, string>> });
  issued.set(token, { model, values: freeze(values) }); return token;
}
