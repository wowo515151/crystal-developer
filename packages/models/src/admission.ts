import { arr, bounded, canonical, clone, decode, digest, featureContent, finite, freeze, identifier, integer, member, modelLimits, obj, parseManifest, populationV2, reject, splitBindingV2, splitV2Content, STATIC_TREATMENT, textBytes, txt, uniqueTexts, validationBindingV2, validationRoles, type AnyModelManifest, type MarginalProfile, type ModelManifest, type ModelManifestV2, type PopulationV2, type ValidationBindingV2, type ValidationRole } from './manifest.ts';
import { nativeRbfFormat, parseNativeRbf, type NativeRbfCoefficients } from './native-rbf.ts';
export type HashText = (text: string) => Promise<string>;
export interface ModelApproval { manifestSHA256: string; coefficientsSHA256: string; receiptSHA256: string; scope: 'synthetic-fixture' | 'independently-observed' }
export interface ModelApprovalV2 extends ModelApproval { schemaVersion: 2; profile: MarginalProfile; procedureId: string; validationPlanSHA256: string; criteriaSHA256: string; auditSHA256: string }
export interface NativeApprovalPins { models: readonly (ModelApproval | ModelApprovalV2)[]; tables: readonly { sha256: string; rightsSHA256: string }[] }
export interface ValidationReceipt {
  schemaVersion: 1; scope: ModelApproval['scope']; modelContentSHA256: string; coefficientsSHA256: string; featuresSHA256: string; splitSHA256: string; datasetSHA256s: string[]; criteriaSHA256: string;
  splitAudit: { membershipSHA256: string; rows: number; sampleOverlaps: number; chemistryOverlaps: number; prototypeOverlaps: number; duplicateOverlaps: number };
  heldOut: { samples: number; minimumSamples: number; outputs: { id: string; unit: string; mae: number; maximumMAE: number; coverage: number | null; minimumCoverage: number | null }[] };
  equivalence: { fixtureSHA256: string; offlineRuntimeSHA256: string; browsers: { engine: 'chromium' | 'firefox' | 'webkit'; runtimeSHA256: string; cases: number; featureMaxAbsError: number; featureTolerance: number; predictionMaxAbsError: number; predictionTolerance: number; initializationMs: number; inferenceMs: number; peakBytes: number | null }[] };
}
export interface Coefficients { schemaVersion: 1; featuresSHA256: string; outputIds: string[]; weights: number[][]; intercepts: number[] }
export const rolePairsV2 = ['trainingSelection', 'trainingCalibration', 'trainingEvaluation', 'selectionCalibration', 'selectionEvaluation', 'calibrationEvaluation'] as const;
export const auditAxesV2 = ['material', 'composition', 'sourceFrame', 'duplicateProxy', 'chemistry', 'sourceFamily'] as const;
type RolePairV2 = typeof rolePairsV2[number];
// Fixed role bitsets: training=1, selection=2, calibration=4, evaluation=8.
const rolePairMasksV2: Record<RolePairV2, number> = { trainingSelection: 3, trainingCalibration: 5, trainingEvaluation: 9, selectionCalibration: 6, selectionEvaluation: 10, calibrationEvaluation: 12 };
export interface OverlapV2 { keysAcrossRoles: number; rolePairs: Record<RolePairV2, number> }
export interface SplitAuditV2 { sha256: string; membershipSHA256: string; groupDefinitionsSHA256: string; axes: Record<typeof auditAxesV2[number], OverlapV2>;
  actualPrototypeAudit: { status: 'unresolved'; overlaps: null }; arbitraryEquivalenceAudit: { status: 'unresolved'; overlaps: null } }
export interface OutputCriteriaV2 { id: string; unit: string; maximumMAE: number; minimumRelativeImprovement: number; unavailablePenalty: number;
  minimumReferenceAvailability: number; minimumPredictionAvailability: number; minimumScoringAvailability: number;
  minimumObservedCoverage: number; maximumHalfWidth: number; minimumCalibrationCompositions: number; minimumEvaluationCompositions: number; alphaNumerator: number; alphaDenominator: number }
export interface CriteriaV2 { minimumCompositions: Record<ValidationRole, number>; minimumGroups: Record<ValidationRole, number>; outputs: OutputCriteriaV2[];
  resources: { maximumInitializationMs: number; maximumInferenceMs: number; maximumPeakBytes: number } }
export const labelStatesV2 = ['valid', 'missing', 'unknown', 'malformed', 'incompatible'] as const;
export const predictionStatesV2 = ['predicted', 'abstained', 'input-invalid', 'unattempted'] as const;
export interface OutputPartitionV2 { potentialObservations: number; cells: Record<typeof labelStatesV2[number], Record<typeof predictionStatesV2[number], number>>;
  compositions: { potential: number; referenceComplete: number; predictionComplete: number; scoredComplete: number } }
export interface OutputEvidenceV2 { id: string; unit: string; partitions: Record<ValidationRole, OutputPartitionV2>;
  calibration: { method: 'composition-max-absolute-residual-v1'; interpretation: 'empirical-no-exchangeability-guarantee'; usableCompositions: number;
    alphaNumerator: number; alphaDenominator: number; rank: number; halfWidth: number };
  evaluation: { mae: number | null; baselineMAE: number | null; intervalCoveredCompositions: number } }
export interface ValidationReceiptV2 extends Omit<ValidationReceipt, 'schemaVersion' | 'splitAudit' | 'heldOut'> {
  schemaVersion: 2; validation: ValidationBindingV2; criteria: CriteriaV2; splitAudit: SplitAuditV2;
  population: { sourceMaterials: number; structurallyRejectedMaterials: number; outsideDomainMaterials: number; domain: PopulationV2; purged: PopulationV2; partitions: Record<ValidationRole, PopulationV2> };
  outputs: OutputEvidenceV2[];
}
export type AnyValidationReceipt = ValidationReceipt | ValidationReceiptV2;
export interface AdmittedModel { readonly id: string; readonly version: string; readonly sha256: string; readonly scope: ModelApproval['scope'] }
export interface AdmittedTable { readonly id: string; readonly version: string; readonly sha256: string }
export interface FeatureTable { schemaVersion: 1; id: string; version: string; rightsSHA256: string; fields: { id: string; unit: string }[]; elements: { element: string; values: number[] }[] }
export interface ModelData { readonly manifest: Readonly<AnyModelManifest>; readonly coefficients: Readonly<Coefficients> | Readonly<NativeRbfCoefficients>; readonly receipt: Readonly<AnyValidationReceipt>; readonly authority: ModelAuthority; readonly hash: HashText }
const issuedModels = new WeakMap<object, ModelData>(), issuedTables = new WeakMap<object, { authority: ModelAuthority; table: FeatureTable }>();
export function modelData(token: AdmittedModel): ModelData { const data = token && issuedModels.get(token); if (!data) reject('native.model', 'MODEL_NOT_ADMITTED'); return data; }
export function tableData(model: AdmittedModel, token?: AdmittedTable): Readonly<FeatureTable> | undefined {
  const data = modelData(model), expected = data.manifest.features.tableSHA256;
  if (expected === null) { if (token) reject('native.unusedTable'); return undefined; }
  const table = token && issuedTables.get(token); if (!table || table.authority !== data.authority || token!.sha256 !== expected) reject('native.table', 'MODEL_NOT_ADMITTED'); return table.table;
}
export function modelContent<T extends AnyModelManifest>(manifest: T | Readonly<T>): Omit<T, 'validationReceiptSHA256'> { const { validationReceiptSHA256: _receipt, ...content } = manifest; return content; }
function parseReceiptV1(raw: unknown): ValidationReceipt {
  bounded(raw, modelLimits.manifestBytes); const data = obj(raw, ['schemaVersion', 'scope', 'modelContentSHA256', 'coefficientsSHA256', 'featuresSHA256', 'splitSHA256', 'datasetSHA256s', 'criteriaSHA256', 'splitAudit', 'heldOut', 'equivalence']);
  if (data.schemaVersion !== 1) reject('receipt.schemaVersion', 'UNSUPPORTED_MODEL'); member(data.scope, ['synthetic-fixture', 'independently-observed'], 'receipt.scope');
  for (const name of ['modelContentSHA256', 'coefficientsSHA256', 'featuresSHA256', 'splitSHA256', 'criteriaSHA256']) digest(data[name]); uniqueTexts(data.datasetSHA256s, 16); for (const value of data.datasetSHA256s) digest(value);
  const audit = obj(data.splitAudit, ['membershipSHA256', 'rows', 'sampleOverlaps', 'chemistryOverlaps', 'prototypeOverlaps', 'duplicateOverlaps']); digest(audit.membershipSHA256); integer(audit.rows, 4, 10000000); for (const key of ['sampleOverlaps', 'chemistryOverlaps', 'prototypeOverlaps', 'duplicateOverlaps']) if (audit[key] !== 0) reject('receipt.splitOverlap');
  const held = obj(data.heldOut, ['samples', 'minimumSamples', 'outputs']); integer(held.samples, 1, 10000000); integer(held.minimumSamples, 1, 10000000); if (held.samples < held.minimumSamples) reject('receipt.samples'); arr(held.outputs, 1, 8); const ids = new Set<string>();
  for (const raw of held.outputs) { const output = obj(raw, ['id', 'unit', 'mae', 'maximumMAE', 'coverage', 'minimumCoverage']); identifier(output.id); if (ids.has(output.id)) reject('receipt.outputDuplicate'); ids.add(output.id); txt(output.unit, 'receipt.unit'); finite(output.mae); finite(output.maximumMAE); if (output.mae < 0 || output.maximumMAE < 0 || output.mae > output.maximumMAE) reject('receipt.accuracy');
    if (output.coverage === null || output.minimumCoverage === null) { if (output.coverage !== null || output.minimumCoverage !== null) reject('receipt.coverage'); }
    else { finite(output.coverage); finite(output.minimumCoverage); if (output.coverage < output.minimumCoverage || output.coverage > 1 || output.minimumCoverage < 0) reject('receipt.coverage'); }
  }
  checkEquivalence(data.equivalence, data.scope === 'independently-observed');
  return freeze(clone(raw as ValidationReceipt));
}
function checkEquivalence(raw: unknown, requireThree: boolean, resources?: CriteriaV2['resources']): void {
  const equivalence = obj(raw, ['fixtureSHA256', 'offlineRuntimeSHA256', 'browsers']); digest(equivalence.fixtureSHA256); digest(equivalence.offlineRuntimeSHA256); arr(equivalence.browsers, 1, 3); const browsers = new Set<string>();
  for (const raw of equivalence.browsers) { const b = obj(raw, ['engine', 'runtimeSHA256', 'cases', 'featureMaxAbsError', 'featureTolerance', 'predictionMaxAbsError', 'predictionTolerance', 'initializationMs', 'inferenceMs', 'peakBytes']); member(b.engine, ['chromium', 'firefox', 'webkit'], 'receipt.browser'); if (browsers.has(b.engine)) reject('receipt.browserDuplicate'); browsers.add(b.engine); digest(b.runtimeSHA256); integer(b.cases, 1, 100000); for (const key of ['featureMaxAbsError', 'featureTolerance', 'predictionMaxAbsError', 'predictionTolerance', 'initializationMs', 'inferenceMs']) { finite(b[key]); if (b[key] < 0) reject('receipt.measurement'); } if ((b.featureMaxAbsError as number) > (b.featureTolerance as number) || (b.predictionMaxAbsError as number) > (b.predictionTolerance as number)) reject('receipt.equivalence'); if (b.peakBytes !== null) integer(b.peakBytes, 1, 1073741824);
    if (resources && (b.peakBytes === null || (b.peakBytes as number) > resources.maximumPeakBytes || (b.initializationMs as number) > resources.maximumInitializationMs || (b.inferenceMs as number) > resources.maximumInferenceMs)) reject('v2.resources');
  }
  if (requireThree && browsers.size !== 3) reject('receipt.supportedBrowsers');
}
function countV2(value: unknown): asserts value is number { integer(value, 0, 10000000); }
function nonnegativeV2(value: unknown): asserts value is number { finite(value); if (value < 0 || value > 1e150) reject('v2.numeric'); }
function fractionV2(value: unknown, positive = true): asserts value is number { finite(value); if (value < 0 || value > 1 || positive && value === 0) reject('v2.fraction'); }
function checkCriteriaV2(raw: unknown): asserts raw is CriteriaV2 {
  const data = obj(raw, ['minimumCompositions', 'minimumGroups', 'outputs', 'resources']);
  for (const key of ['minimumCompositions', 'minimumGroups']) { const minima = obj(data[key], validationRoles); for (const value of Object.values(minima)) integer(value, 1, 10000000); }
  arr(data.outputs, 1, 8); const ids = new Set<string>();
  for (const rawOutput of data.outputs) {
    const output = obj(rawOutput, ['id', 'unit', 'maximumMAE', 'minimumRelativeImprovement', 'unavailablePenalty', 'minimumReferenceAvailability', 'minimumPredictionAvailability', 'minimumScoringAvailability', 'minimumObservedCoverage', 'maximumHalfWidth', 'minimumCalibrationCompositions', 'minimumEvaluationCompositions', 'alphaNumerator', 'alphaDenominator']);
    identifier(output.id); txt(output.unit, 'v2.criteria.unit'); if (ids.has(output.id)) reject('v2.criteria.duplicateOutput'); ids.add(output.id);
    for (const key of ['maximumMAE', 'unavailablePenalty', 'maximumHalfWidth']) nonnegativeV2(output[key]); if (output.unavailablePenalty === 0) reject('v2.criteria.penalty');
    for (const key of ['minimumRelativeImprovement', 'minimumReferenceAvailability', 'minimumPredictionAvailability', 'minimumScoringAvailability', 'minimumObservedCoverage']) fractionV2(output[key]);
    if (output.minimumRelativeImprovement === 1) reject('v2.criteria.improvement');
    integer(output.minimumCalibrationCompositions, 1, 10000000); integer(output.minimumEvaluationCompositions, 1, 10000000);
    integer(output.alphaNumerator, 1, 999999); integer(output.alphaDenominator, 2, 1000000); if (output.alphaNumerator >= output.alphaDenominator) reject('v2.alpha');
  }
  const resources = obj(data.resources, ['maximumInitializationMs', 'maximumInferenceMs', 'maximumPeakBytes']);
  nonnegativeV2(resources.maximumInitializationMs); nonnegativeV2(resources.maximumInferenceMs); integer(resources.maximumPeakBytes, 1, 1073741824);
}
function auditContentV2(audit: SplitAuditV2): Omit<SplitAuditV2, 'sha256'> { const { sha256: _hash, ...content } = audit; return content; }
function checkAuditV2(raw: unknown, profile: MarginalProfile, maximumKeys: number): asserts raw is SplitAuditV2 {
  const data = obj(raw, ['sha256', 'membershipSHA256', 'groupDefinitionsSHA256', 'axes', 'actualPrototypeAudit', 'arbitraryEquivalenceAudit']);
  for (const key of ['sha256', 'membershipSHA256', 'groupDefinitionsSHA256']) digest(data[key]);
  const axes = obj(data.axes, auditAxesV2), required = new Set<string>(['material', 'composition', 'sourceFrame', 'duplicateProxy', profile === 'chemistry-held-out-v1' ? 'chemistry' : 'sourceFamily']);
  for (const [axis, rawOverlap] of Object.entries(axes)) {
    const overlap = obj(rawOverlap, ['keysAcrossRoles', 'rolePairs']); integer(overlap.keysAcrossRoles, 0, maximumKeys);
    const pairs = obj(overlap.rolePairs, rolePairsV2); for (const value of Object.values(pairs)) integer(value, 0, overlap.keysAcrossRoles);
    const sum = Object.values(pairs).reduce<number>((total, value) => total + (value as number), 0);
    if (sum < overlap.keysAcrossRoles || sum > 6 * overlap.keysAcrossRoles || required.has(axis) && overlap.keysAcrossRoles !== 0) reject('v2.axisOverlap');
    for (let i = 0; i < rolePairsV2.length; i++) for (let j = i + 1; j < rolePairsV2.length; j++) {
      const first = rolePairsV2[i], second = rolePairsV2[j], shared = Math.max(0, (pairs[first] as number) + (pairs[second] as number) - overlap.keysAcrossRoles);
      const union = rolePairMasksV2[first] | rolePairMasksV2[second];
      for (const pair of rolePairsV2) if ((rolePairMasksV2[pair] & union) === rolePairMasksV2[pair] && (pairs[pair] as number) < shared) reject('v2.pairUnionConsistency');
    }
  }
  for (const key of ['actualPrototypeAudit', 'arbitraryEquivalenceAudit']) {
    const unresolved = obj(data[key], ['status', 'overlaps']); if (unresolved.status !== 'unresolved' || unresolved.overlaps !== null) reject('v2.unresolvedAuditCannotBeZero');
  }
}
function checkOutputPartitionV2(raw: unknown, population: PopulationV2): asserts raw is OutputPartitionV2 {
  const data = obj(raw, ['potentialObservations', 'cells', 'compositions']); countV2(data.potentialObservations);
  const cells = obj(data.cells, labelStatesV2); let observations = 0, valid = 0, predicted = 0, scored = 0;
  for (const label of labelStatesV2) {
    const values = obj(cells[label], predictionStatesV2);
    for (const [prediction, value] of Object.entries(values)) { countV2(value); observations += value; if (label === 'valid') valid += value; if (prediction === 'predicted') predicted += value; if (label === 'valid' && prediction === 'predicted') scored += value; }
  }
  if (observations !== data.potentialObservations) reject('v2.observationConservation');
  const groups = obj(data.compositions, ['potential', 'referenceComplete', 'predictionComplete', 'scoredComplete']); for (const value of Object.values(groups)) countV2(value);
  const n = groups.potential as number, references = groups.referenceComplete as number, predictions = groups.predictionComplete as number, complete = groups.scoredComplete as number;
  if (n !== population.compositions || observations < n || observations > population.observations || references > n || predictions > n
      || references > valid || predictions > predicted || complete > scored || observations - valid < n - references || observations - predicted < n - predictions
      || observations - scored < n - complete
      || (references === n) !== (valid === observations) || (predictions === n) !== (predicted === observations)
      || complete > Math.min(references, predictions) || complete < Math.max(0, references + predictions - n)) reject('v2.compositionConservation');
}
function parseReceiptV2(raw: unknown): ValidationReceiptV2 {
  bounded(raw, modelLimits.manifestBytes);
  const data = obj(raw, ['schemaVersion', 'scope', 'modelContentSHA256', 'coefficientsSHA256', 'featuresSHA256', 'splitSHA256', 'datasetSHA256s', 'criteriaSHA256', 'validation', 'criteria', 'splitAudit', 'population', 'outputs', 'equivalence']);
  if (data.schemaVersion !== 2) reject('v2.receiptVersion'); member(data.scope, ['synthetic-fixture', 'independently-observed'], 'v2.scope');
  for (const key of ['modelContentSHA256', 'coefficientsSHA256', 'featuresSHA256', 'splitSHA256', 'criteriaSHA256']) digest(data[key]);
  uniqueTexts(data.datasetSHA256s, 16); if (!data.datasetSHA256s.length) reject('v2.datasets'); for (const value of data.datasetSHA256s) digest(value);
  validationBindingV2(data.validation); checkCriteriaV2(data.criteria);
  const population = obj(data.population, ['sourceMaterials', 'structurallyRejectedMaterials', 'outsideDomainMaterials', 'domain', 'purged', 'partitions']);
  for (const key of ['sourceMaterials', 'structurallyRejectedMaterials', 'outsideDomainMaterials']) countV2(population[key]);
  populationV2(population.domain); populationV2(population.purged); const partitions = obj(population.partitions, validationRoles);
  for (const value of Object.values(partitions)) populationV2(value);
  if (population.sourceMaterials !== (population.structurallyRejectedMaterials as number) + (population.outsideDomainMaterials as number) + population.domain.materials) reject('v2.sourceConservation');
  for (const key of ['materials', 'compositions', 'observations'] as const) {
    if (population.domain[key] !== population.purged[key] + Object.values(partitions).reduce<number>((total, value) => total + (value as PopulationV2)[key], 0)) reject('v2.partitionConservation');
  }
  const retainedGroups = Object.values(partitions).reduce<number>((total, value) => total + (value as PopulationV2).groups, 0);
  if (retainedGroups > population.domain.groups || population.purged.groups > population.domain.groups || population.domain.groups > retainedGroups + population.purged.groups) reject('v2.groupConservation');
  checkAuditV2(data.splitAudit, data.validation.profile, population.domain.materials);
  if (data.splitAudit.membershipSHA256 !== data.validation.membershipSHA256 || data.splitAudit.groupDefinitionsSHA256 !== data.validation.groupDefinitionsSHA256) reject('v2.auditBinding');
  arr(data.outputs, 1, 8); const ids = new Set<string>();
  for (const rawOutput of data.outputs) {
    const output = obj(rawOutput, ['id', 'unit', 'partitions', 'calibration', 'evaluation']); identifier(output.id); txt(output.unit, 'v2.output.unit');
    if (ids.has(output.id)) reject('v2.outputDuplicate'); ids.add(output.id);
    const roles = obj(output.partitions, validationRoles);
    for (const role of validationRoles) checkOutputPartitionV2(roles[role], partitions[role] as PopulationV2);
    const calibration = obj(output.calibration, ['method', 'interpretation', 'usableCompositions', 'alphaNumerator', 'alphaDenominator', 'rank', 'halfWidth']);
    if (calibration.method !== 'composition-max-absolute-residual-v1' || calibration.interpretation !== 'empirical-no-exchangeability-guarantee') reject('v2.calibrationMethod');
    integer(calibration.usableCompositions, 1, 10000000); integer(calibration.alphaNumerator, 1, 999999); integer(calibration.alphaDenominator, 2, 1000000); integer(calibration.rank, 1, 10000000); nonnegativeV2(calibration.halfWidth);
    if (calibration.alphaNumerator >= calibration.alphaDenominator || calibration.usableCompositions !== (roles.calibration as OutputPartitionV2).compositions.scoredComplete) reject('v2.calibrationPopulation');
    const rank = Math.floor(((calibration.usableCompositions + 1) * (calibration.alphaDenominator - calibration.alphaNumerator) + calibration.alphaDenominator - 1) / calibration.alphaDenominator);
    if (rank > calibration.usableCompositions || calibration.rank !== rank) reject('v2.finiteCalibrationRank');
    const evaluation = obj(output.evaluation, ['mae', 'baselineMAE', 'intervalCoveredCompositions']), counts = (roles.evaluation as OutputPartitionV2).compositions;
    if ((evaluation.mae === null) !== (counts.scoredComplete === 0) || (evaluation.baselineMAE === null) !== (counts.referenceComplete === 0)) reject('v2.metricDenominator');
    if (evaluation.mae !== null) nonnegativeV2(evaluation.mae); if (evaluation.baselineMAE !== null) nonnegativeV2(evaluation.baselineMAE);
    integer(evaluation.intervalCoveredCompositions, 0, counts.scoredComplete);
  }
  for (const role of validationRoles) {
    if ((partitions[role] as PopulationV2).observations !== data.outputs.reduce<number>((total, output) => total + (output as OutputEvidenceV2).partitions[role].potentialObservations, 0)) reject('v2.outputObservationConservation');
  }
  checkEquivalence(data.equivalence, true, data.criteria.resources);
  return freeze(clone(raw as ValidationReceiptV2));
}
function parseReceipt(raw: unknown): AnyValidationReceipt {
  bounded(raw, modelLimits.manifestBytes);
  if (raw && typeof raw === 'object' && !Array.isArray(raw) && (raw as Record<string, unknown>).schemaVersion === 2) return parseReceiptV2(raw);
  return parseReceiptV1(raw);
}
async function bindV2(manifest: Readonly<ModelManifestV2>, receipt: Readonly<ValidationReceiptV2>, pin: ModelApprovalV2, hash: HashText): Promise<void> {
  const split = manifest.training.split;
  if (pin.profile !== split.profile || pin.procedureId !== split.procedureId || pin.validationPlanSHA256 !== split.validationPlanSHA256
      || pin.criteriaSHA256 !== split.criteriaSHA256 || pin.auditSHA256 !== receipt.splitAudit.sha256
      || receipt.criteriaSHA256 !== split.criteriaSHA256 || canonical(receipt.validation) !== canonical(splitBindingV2(split))) reject('v2.approvalProfileBinding');
  if (await hash(canonical(splitV2Content(split))) !== split.sha256 || await hash(canonical(receipt.criteria)) !== receipt.criteriaSHA256
      || await hash(canonical(auditContentV2(receipt.splitAudit))) !== receipt.splitAudit.sha256) reject('v2.proofPreimage', 'INTEGRITY_MISMATCH');
  for (const dataset of manifest.training.datasets) if (!split.sourceSHA256s.includes(dataset.sha256)) reject('v2.sourceBinding');
  for (const role of validationRoles) {
    const population = receipt.population.partitions[role];
    if (canonical(population) !== canonical(split.partitions[role].population)
        || population.compositions < receipt.criteria.minimumCompositions[role] || population.groups < receipt.criteria.minimumGroups[role]) reject('v2.partitionMinimumOrBinding');
  }
  if (receipt.outputs.length !== manifest.outputs.length || receipt.criteria.outputs.length !== manifest.outputs.length) reject('v2.outputCount');
  for (const output of manifest.outputs) {
    const evidence = receipt.outputs.find(value => value.id === output.id), criteria = receipt.criteria.outputs.find(value => value.id === output.id), uncertainty = output.uncertainty;
    if (!evidence || !criteria || evidence.unit !== output.unit || criteria.unit !== output.unit || uncertainty.kind !== 'empirical-interval-v2') reject('v2.outputBinding');
    const calibration = evidence.calibration, evaluation = evidence.evaluation, population = evidence.partitions.evaluation.compositions;
    if (population.potential === 0 || population.referenceComplete === 0 || population.scoredComplete === 0 || evaluation.mae === null || evaluation.baselineMAE === null) reject('v2.missingEvaluation');
    const observed = evaluation.intervalCoveredCompositions / population.scoredComplete, nominal = (calibration.alphaDenominator - calibration.alphaNumerator) / calibration.alphaDenominator;
    if (calibration.usableCompositions < criteria.minimumCalibrationCompositions || population.scoredComplete < criteria.minimumEvaluationCompositions
        || calibration.alphaNumerator !== criteria.alphaNumerator || calibration.alphaDenominator !== criteria.alphaDenominator
        || calibration.halfWidth > criteria.maximumHalfWidth || uncertainty.minus !== calibration.halfWidth || uncertainty.plus !== calibration.halfWidth
        || uncertainty.calibrationSHA256 !== split.partitions.calibration.sha256 || uncertainty.nominalCoverage !== nominal
        || uncertainty.observedCoverage !== observed || uncertainty.minimumCoverage !== criteria.minimumObservedCoverage) reject('v2.calibrationBinding');
    if (population.referenceComplete / population.potential < criteria.minimumReferenceAvailability
        || population.predictionComplete / population.potential < criteria.minimumPredictionAvailability
        || population.scoredComplete / population.potential < criteria.minimumScoringAvailability
        || evaluation.mae > criteria.maximumMAE || observed < criteria.minimumObservedCoverage) reject('v2.heldOutCriteria');
    const available = population.scoredComplete / population.referenceComplete;
    const penalized = evaluation.mae * available + criteria.unavailablePenalty * (1 - available);
    if (evaluation.baselineMAE <= 0 || penalized > evaluation.baselineMAE * (1 - criteria.minimumRelativeImprovement)) reject('v2.baselineImprovement');
  }
}
export interface PredictionValidationScopeV2 { schemaVersion: 2; profile: MarginalProfile; procedureId: string; validationPlanSHA256: string; criteriaSHA256: string;
  heldOutAxis: 'chemistry-element-set' | 'source-SG-anonymous-count-proxy'; otherAxisOverlaps: OverlapV2;
  actualPrototypeAudit: 'unresolved'; arbitraryEquivalenceAudit: 'unresolved'; scientificAdmission: false; interpretation: 'marginal-computed-target-only-no-joint-or-experimental-claim' }
export function predictionValidationScope(model: AdmittedModel): Readonly<PredictionValidationScopeV2> | undefined {
  const data = modelData(model); if (data.manifest.schemaVersion === 1) return undefined;
  if (data.receipt.schemaVersion !== 2) reject('v2.receiptVersion');
  const split = data.manifest.training.split, chemistry = split.profile === 'chemistry-held-out-v1';
  const scope: PredictionValidationScopeV2 = { schemaVersion: 2, profile: split.profile, procedureId: split.procedureId, validationPlanSHA256: split.validationPlanSHA256, criteriaSHA256: split.criteriaSHA256,
    heldOutAxis: chemistry ? 'chemistry-element-set' : 'source-SG-anonymous-count-proxy', otherAxisOverlaps: data.receipt.splitAudit.axes[chemistry ? 'sourceFamily' : 'chemistry'],
    actualPrototypeAudit: 'unresolved', arbitraryEquivalenceAudit: 'unresolved', scientificAdmission: false, interpretation: 'marginal-computed-target-only-no-joint-or-experimental-claim' };
  return freeze(scope);
}
function isApprovalV2(pin: ModelApproval | ModelApprovalV2): pin is ModelApprovalV2 { return 'schemaVersion' in pin && pin.schemaVersion === 2; }
/** Native owner supplies reviewed pins and its hash implementation. Neither can originate in model JSON.
 * Parsing/measurement checks are not independent scientific review; exact approved receipt pins are required.
 */
export class ModelAuthority {
  #pins: NativeApprovalPins; #hash: HashText;
  constructor(pins: NativeApprovalPins, hash: HashText) {
    if (typeof hash !== 'function') reject('native.hash'); bounded(pins, 131072); const p = obj(pins, ['models', 'tables']); arr(p.models, 0, 64); arr(p.tables, 0, 16);
    const models = new Set<string>(), tables = new Set<string>();
    for (const raw of p.models) {
      const versioned = raw && typeof raw === 'object' && Object.hasOwn(raw, 'schemaVersion');
      const pin = obj(raw, versioned ? ['schemaVersion', 'manifestSHA256', 'coefficientsSHA256', 'receiptSHA256', 'scope', 'profile', 'procedureId', 'validationPlanSHA256', 'criteriaSHA256', 'auditSHA256'] : ['manifestSHA256', 'coefficientsSHA256', 'receiptSHA256', 'scope']);
      if (versioned) { if (pin.schemaVersion !== 2) reject('approval.schemaVersion'); member(pin.profile, ['chemistry-held-out-v1', 'source-family-held-out-v1'], 'approval.profile'); identifier(pin.procedureId); for (const key of ['validationPlanSHA256', 'criteriaSHA256', 'auditSHA256']) digest(pin[key]); }
      digest(pin.manifestSHA256); digest(pin.coefficientsSHA256); digest(pin.receiptSHA256); member(pin.scope, ['synthetic-fixture', 'independently-observed'], 'approval.scope'); if (models.has(pin.manifestSHA256)) reject('approval.duplicate'); models.add(pin.manifestSHA256);
    }
    for (const raw of p.tables) { const pin = obj(raw, ['sha256', 'rightsSHA256']); digest(pin.sha256); digest(pin.rightsSHA256); if (tables.has(pin.sha256)) reject('approval.tableDuplicate'); tables.add(pin.sha256); }
    this.#pins = freeze(clone(pins)); this.#hash = hash;
  }
  async admit(manifestText: string, coefficientText: string, receiptText: string): Promise<AdmittedModel> {
    const manifest = parseManifest(decode(manifestText, modelLimits.manifestBytes)), coefficientsRaw = decode(coefficientText, modelLimits.coefficientBytes), receipt = parseReceipt(decode(receiptText, modelLimits.manifestBytes));
    if (manifest.schemaVersion !== receipt.schemaVersion) reject('approval.schemaVersion');
    const sha256 = await this.#hash(manifestText), coefficientsSHA256 = await this.#hash(coefficientText), receiptSHA256 = await this.#hash(receiptText); for (const h of [sha256, coefficientsSHA256, receiptSHA256]) digest(h);
    const pin = this.#pins.models.find(pin => pin.manifestSHA256 === sha256); if (!pin) reject('approval.model', 'MODEL_NOT_ADMITTED');
    if ((manifest.schemaVersion === 2) !== isApprovalV2(pin)) reject('approval.versionProfile', 'MODEL_NOT_ADMITTED');
    if (pin.coefficientsSHA256 !== coefficientsSHA256 || manifest.coefficients.sha256 !== coefficientsSHA256 || pin.receiptSHA256 !== receiptSHA256 || manifest.validationReceiptSHA256 !== receiptSHA256 || receipt.coefficientsSHA256 !== coefficientsSHA256 || receipt.modelContentSHA256 !== await this.#hash(canonical(modelContent<AnyModelManifest>(manifest))) || receipt.featuresSHA256 !== manifest.features.sha256 || manifest.features.sha256 !== await this.#hash(canonical(featureContent(manifest.features))) || receipt.splitSHA256 !== manifest.training.split.sha256 || canonical(receipt.datasetSHA256s.slice().sort()) !== canonical(manifest.training.datasets.map(dataset => dataset.sha256).sort())) reject('approval.binding', 'INTEGRITY_MISMATCH');
    if (pin.scope !== receipt.scope || (manifest.purpose === 'synthetic-fixture') !== (receipt.scope === 'synthetic-fixture') || manifest.purpose === 'candidate-prediction' && manifest.training.datasets.some(dataset => dataset.targetKind === 'synthetic-fixture')) reject('approval.scope');
    // The exact reviewed manifest/content/receipt pins above already bind output methods,
    // versions, static treatment and dataset digests. Source IDs alone confer no authority.
    if (manifest.domain.context.thermodynamicTreatment === STATIC_TREATMENT && manifest.training.datasets.some(dataset => dataset.targetKind !== (pin.scope === 'synthetic-fixture' ? 'synthetic-fixture' : 'computed-method-specific'))) reject('approval.staticTargetKind');
    for (const key of ['data', 'coefficients', 'descriptors', 'references'] as const) if (manifest.rights[key] !== 'permitted') reject('rights.' + key, 'MODEL_NOT_ADMITTED');
    if (textBytes(coefficientText, modelLimits.coefficientBytes) !== manifest.coefficients.bytes) reject('coefficients.bytes', 'INTEGRITY_MISMATCH');
    if (manifest.schemaVersion === 1 && receipt.schemaVersion === 1 && (receipt.splitAudit.rows !== Object.values(manifest.training.split.partitions).reduce((sum, part) => sum + part.count, 0) || receipt.heldOut.samples !== manifest.training.split.partitions.evaluation.count)) reject('receipt.partitionCounts');
    let admittedCoefficients: Readonly<Coefficients> | Readonly<NativeRbfCoefficients>;
    if (manifest.format === nativeRbfFormat) {
      const coefficients = parseNativeRbf(coefficientsRaw, manifest);
      if (await this.#hash(canonical(coefficients.model)) !== coefficients.sourceModelSHA256) reject('coefficients.rbfSourceModel', 'INTEGRITY_MISMATCH');
      admittedCoefficients = coefficients;
    } else {
      const coefficients = obj(coefficientsRaw, ['schemaVersion', 'featuresSHA256', 'outputIds', 'weights', 'intercepts']); if (coefficients.schemaVersion !== 1 || coefficients.featuresSHA256 !== manifest.features.sha256 || canonical(coefficients.outputIds) !== canonical(manifest.outputs.map(output => output.id))) reject('coefficients.shape');
      arr(coefficients.weights, manifest.outputs.length, manifest.outputs.length); arr(coefficients.intercepts, manifest.outputs.length, manifest.outputs.length);
      for (const row of coefficients.weights) { arr(row, manifest.features.specs.length, manifest.features.specs.length); for (const value of row) finite(value); } for (const value of coefficients.intercepts) finite(value);
      admittedCoefficients = freeze(clone(coefficientsRaw as Coefficients));
    }
    if (manifest.schemaVersion === 1 && receipt.schemaVersion === 1) {
      if (receipt.heldOut.outputs.length !== manifest.outputs.length) reject('receipt.outputs');
      for (const output of manifest.outputs) { const actual = receipt.heldOut.outputs.find(item => item.id === output.id); if (!actual || actual.unit !== output.unit || output.uncertainty.kind === 'empirical-interval' && (actual.coverage === null || actual.minimumCoverage === null || actual.coverage < output.uncertainty.coverage || output.uncertainty.calibrationSHA256 !== manifest.training.split.partitions.calibration.sha256)) reject('receipt.outputBinding'); }
    } else if (manifest.schemaVersion === 2 && receipt.schemaVersion === 2 && isApprovalV2(pin)) await bindV2(manifest, receipt, pin, this.#hash);
    else reject('approval.schemaVersion');
    const token = freeze({ id: manifest.id, version: manifest.version, sha256, scope: pin.scope }); issuedModels.set(token, { authority: this, hash: this.#hash, manifest, coefficients: admittedCoefficients, receipt }); return token;
  }
  async admitTable(text: string): Promise<AdmittedTable> {
    const raw = decode(text, modelLimits.tableBytes), data = obj(raw, ['schemaVersion', 'id', 'version', 'rightsSHA256', 'fields', 'elements']); if (data.schemaVersion !== 1) reject('table.schemaVersion', 'UNSUPPORTED_MODEL'); identifier(data.id); txt(data.version, 'table.version'); digest(data.rightsSHA256);
    const sha256 = await this.#hash(text); digest(sha256); const pin = this.#pins.tables.find(pin => pin.sha256 === sha256 && pin.rightsSHA256 === data.rightsSHA256); if (!pin) reject('approval.table', 'MODEL_NOT_ADMITTED');
    arr(data.fields, 1, modelLimits.tableFields); const fields = new Set<string>(); for (const raw of data.fields) { const f = obj(raw, ['id', 'unit']); identifier(f.id); txt(f.unit, 'table.unit', 64); if (fields.has(f.id)) reject('table.fieldDuplicate'); fields.add(f.id); }
    arr(data.elements, 1, modelLimits.elements); const elements = new Set<string>(); for (const raw of data.elements) { const e = obj(raw, ['element', 'values']); if (typeof e.element !== 'string' || !/^[A-Z][a-z]?$/.test(e.element) || elements.has(e.element)) reject('table.element'); elements.add(e.element); arr(e.values, data.fields.length, data.fields.length); for (const value of e.values) finite(value); }
    const token = freeze({ id: data.id, version: data.version, sha256 }); issuedTables.set(token, { authority: this, table: freeze(clone(raw as FeatureTable)) }); return token;
  }
}
