import { ModelAuthority, modelContent, type Coefficients, type FeatureTable, type ValidationReceipt } from '../../packages/models/src/admission.ts';
import { canonical, featureContent, STATIC_TREATMENT, type ModelManifest } from '../../packages/models/src/manifest.ts';
import type { HashText } from '../../packages/models/src/admission.ts';
import type { DomainManifest, DomainProfile } from '../../packages/models/src/domain.ts';
import { tutorialProvenance, tutorialStructure } from '../../apps/web/src/tutorial.ts';
export const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
export type Observe = (name: string, work: () => void | Promise<void>) => Promise<void>;
export function assert(value: unknown): asserts value { if (!value) { const error = new Error(); Object.assign(error, { code: 'MODEL_FIXTURE_ASSERTION' }); throw error; } }
export async function rejects(work: () => unknown | Promise<unknown>, code?: string) { let caught = false; try { await work(); } catch (error) { caught = true; if (code) assert(error && typeof error === 'object' && 'code' in error && error.code === code); } assert(caught); }
/** All numbers, descriptor values, receipt measurements and targets here are synthetic software fixtures. */
export async function fixture(hash: HashText, mutate: (m: ModelManifest, r: ValidationReceipt, c: Coefficients, t: FeatureTable) => void = () => {}) {
  const h = await hash('synthetic-software-fixture'), partition = async (name: string) => ({ sha256: await hash('synthetic-partition:' + name), count: 4 });
  const table: FeatureTable = { schemaVersion: 1, id: 'table:synthetic-index', version: '1', rightsSHA256: h, fields: [{ id: 'synthetic-index', unit: '1' }], elements: [{ element: 'Cs', values: [2] }, { element: 'Cl', values: [6] }] };
  const manifest: ModelManifest = { schemaVersion: 1, id: 'model:synthetic-affine', version: '1', format: 'affine-f64-v1', purpose: 'synthetic-fixture', coefficients: { sha256: h, bytes: 1 },
    features: { id: 'features:synthetic', version: '1', sha256: h, tableSHA256: h, specs: [{ id: 'feature:index-mean', kind: 'element_mean', field: 'synthetic-index', unit: '1' }, { id: 'feature:temperature', kind: 'condition', field: 'temperatureK', unit: 'K' }], means: [2, 300], scales: [2, 10], missing: 'abstain' },
    domain: { elements: ['Cs', 'Cl'], prototypeIds: [], subject: 'composition', geometry: ['not_used'], conditionBounds: { temperatureK: { min: 290, max: 310 } }, context: { form: 'synthetic-composition-fixture', measurementMethod: 'synthetic-math-fixture' }, featureBounds: [{ min: 2, max: 6 }, { min: 290, max: 310 }], limitation: 'Synthetic math only; no physical property, training accuracy or production model claim.' },
    outputs: [{ id: 'output:synthetic-density', metric: 'density', unit: 'kg/m3', target: 'Synthetic affine number, not a density measurement or validated predictor.', methodId: 'model:synthetic-affine', methodVersion: '1', bounds: { min: 0.001, max: 100 }, uncertainty: { kind: 'unknown', reasons: ['No scientific calibration; synthetic software test'] } }],
    training: { datasets: [{ id: 'data:synthetic-math', version: '1', sha256: h, targetKind: 'synthetic-fixture', rightsSHA256: h }], split: { sha256: h, grouping: ['chemistry', 'prototype', 'near-duplicate'], partitions: { training: await partition('training'), selection: await partition('selection'), calibration: await partition('calibration'), evaluation: await partition('evaluation') } } },
    rights: { data: 'permitted', coefficients: 'permitted', descriptors: 'permitted', references: 'permitted', noticeSHA256: h }, validationReceiptSHA256: h, maxBatch: 16, maxWork: 1000 };
  const coefficients: Coefficients = { schemaVersion: 1, featuresSHA256: h, outputIds: ['output:synthetic-density'], weights: [[3, 2]], intercepts: [1] };
  const receipt: ValidationReceipt = { schemaVersion: 1, scope: 'synthetic-fixture', modelContentSHA256: h, coefficientsSHA256: h, featuresSHA256: h, splitSHA256: h, datasetSHA256s: [h], criteriaSHA256: h,
    splitAudit: { membershipSHA256: h, rows: 16, sampleOverlaps: 0, chemistryOverlaps: 0, prototypeOverlaps: 0, duplicateOverlaps: 0 }, heldOut: { samples: 4, minimumSamples: 4, outputs: [{ id: 'output:synthetic-density', unit: 'kg/m3', mae: 0, maximumMAE: 0, coverage: null, minimumCoverage: null }] },
    equivalence: { fixtureSHA256: h, offlineRuntimeSHA256: h, browsers: [{ engine: 'chromium', runtimeSHA256: h, cases: 2, featureMaxAbsError: 0, featureTolerance: 0, predictionMaxAbsError: 0, predictionTolerance: 0, initializationMs: 0, inferenceMs: 0, peakBytes: null }] } };
  mutate(manifest, receipt, coefficients, table);
  const tableText = JSON.stringify(table); manifest.features.tableSHA256 = await hash(tableText); manifest.features.sha256 = await hash(canonical(featureContent(manifest.features))); coefficients.featuresSHA256 = manifest.features.sha256;
  const coefficientText = JSON.stringify(coefficients); manifest.coefficients = { sha256: await hash(coefficientText), bytes: new TextEncoder().encode(coefficientText).length };
  receipt.modelContentSHA256 = await hash(canonical(modelContent(manifest))); receipt.coefficientsSHA256 = manifest.coefficients.sha256; receipt.featuresSHA256 = manifest.features.sha256; receipt.splitSHA256 = manifest.training.split.sha256; receipt.datasetSHA256s = manifest.training.datasets.map(dataset => dataset.sha256);
  const receiptText = JSON.stringify(receipt); manifest.validationReceiptSHA256 = await hash(receiptText); const manifestText = JSON.stringify(manifest), pins = { models: [{ manifestSHA256: await hash(manifestText), coefficientsSHA256: manifest.coefficients.sha256, receiptSHA256: manifest.validationReceiptSHA256, scope: 'synthetic-fixture' as const }], tables: [{ sha256: await hash(tableText), rightsSHA256: table.rightsSHA256 }] }, authority = new ModelAuthority(pins, hash);
  return { manifest, receipt, coefficients, table, manifestText, coefficientText, receiptText, tableText, pins, authority, admit: () => authority.admit(manifestText, coefficientText, receiptText) };
}
export function candidate() {
  return { composition: { id: 'composition:synthetic-CsCl', kind: 'composition', formulaLabel: 'CsCl synthetic software fixture', basis: 'formula-unit', basisStatus: 'exact', elements: [{ element: 'Cs', amount: '1' }, { element: 'Cl', amount: '1' }], provenance: clone(tutorialProvenance) },
    conditions: { temperatureK: 300 }, context: { form: 'synthetic-composition-fixture', measurementMethod: 'synthetic-math-fixture' } };
}
/** Static software fixture only; this does not describe a reviewed real DFT method. */
export function makeStaticFixture(manifest: ModelManifest, coefficients: Coefficients): void {
  manifest.domain.conditionBounds = {};
  manifest.domain.context.thermodynamicTreatment = STATIC_TREATMENT;
  manifest.features.specs = [manifest.features.specs[0]];
  manifest.features.means = [manifest.features.means[0]];
  manifest.features.scales = [manifest.features.scales[0]];
  manifest.domain.featureBounds = [manifest.domain.featureBounds[0]];
  coefficients.weights = coefficients.weights.map(row => [row[0]]);
}
export function staticCandidate() { const input = candidate(); return { ...input, conditions: {}, context: { ...input.context, thermodynamicTreatment: STATIC_TREATMENT } }; }
export function structureCandidate() { const raw = candidate(); return { ...raw, prototypeId: 'prototype:synthetic-two-site', phase: { id: tutorialStructure.phaseId, kind: 'phase', compositionId: raw.composition.id, formulaLabel: 'CsCl', label: 'Synthetic hypothetical fixture', structureIds: [tutorialStructure.id], provenance: clone(tutorialProvenance) }, structure: clone(tutorialStructure) }; }
export function domain(profile: DomainProfile): DomainManifest {
  const hash = 'a'.repeat(64), node = (id: string, metric: DomainManifest['nodes'][number]['metric'], unit: string): DomainManifest['nodes'][number] => ({ id, kind: 'prediction', metric, unit, conditionsSHA256: hash, modelSHA256: hash, outputId: 'output:' + id }), derived = (id: string, metric: DomainManifest['nodes'][number]['metric'], unit: string, method: string, inputs: string[]): DomainManifest['nodes'][number] => ({ id, kind: 'derivation', metric, unit, conditionsSHA256: hash, method, version: '1.0.0', inputs });
  const common = { schemaVersion: 1 as const, id: 'domain:synthetic-' + profile, version: '1', profile, conditionsSHA256: hash, limitations: ['Dependency contract test only; no installed models or physical calculations.'] };
  if (profile === 'pv-absorber') return { ...common, economicBoundary: 'active-layer-area', nodes: [node('gap', 'band_gap_fundamental', 'eV'), node('stability', 'formation_energy', 'eV/atom'), node('slme', 'predicted_slme', '1'), node('density', 'density', 'kg/m3')], outputs: { bandgap: 'gap', stability: 'stability', performance: 'slme', density: 'density' } };
  if (profile === 'thermoelectric') return { ...common, economicBoundary: 'processed-leg', nodes: [node('S', 'seebeck', 'V/K'), node('sigma', 'electrical_conductivity', 'S/m'), node('ke', 'kappa_e', 'W/(m*K)'), node('kl', 'kappa_l', 'W/(m*K)'), derived('k', 'kappa_total', 'W/(m*K)', 'total-kappa-v1', ['ke', 'kl']), derived('pf', 'power_factor', 'W/(m*K^2)', 'power-factor-v1', ['S', 'sigma']), derived('zt', 'zt', '1', 'zt-total-v1', ['pf', 'k'])], outputs: { seebeck: 'S', conductivity: 'sigma', thermal: 'k', powerFactor: 'pf', zt: 'zt' } };
  if (profile === 'structural-ceramic') return { ...common, economicBoundary: 'accepted-ceramic-piece', nodes: [node('rho', 'density', 'kg/m3'), node('K', 'bulk_modulus', 'Pa'), node('G', 'shear_modulus', 'Pa'), derived('E', 'young_modulus', 'Pa', 'isotropic-young-v1', ['K', 'G']), derived('specific', 'specific_stiffness', 'Pa*m3/kg', 'specific-stiffness-v1', ['E', 'rho'])], outputs: { density: 'rho', bulk: 'K', shear: 'G', young: 'E', specificStiffness: 'specific' } };
  return { ...common, economicBoundary: 'detector-scenario', nodes: [{ id: 'eqe', kind: 'evidence', metric: 'eqe', unit: '1', conditionsSHA256: hash, sourceSHA256: hash }, { id: 'noise', kind: 'evidence', metric: 'noise_current', unit: 'A/sqrt(Hz)', conditionsSHA256: hash, sourceSHA256: hash }, derived('R', 'responsivity', 'A/W', 'eqe-responsivity-v1', ['eqe']), derived('I', 'photocurrent', 'A', 'spectral-photocurrent-v1', ['R']), derived('NEP', 'nep', 'W/sqrt(Hz)', 'nep-v1', ['R', 'noise']), derived('D', 'detectivity', 'cm*sqrt(Hz)/W', 'specific-detectivity-v1', ['NEP'])], outputs: { response: 'R', photocurrent: 'I', noise: 'noise', nep: 'NEP', detectivity: 'D' } };
}
