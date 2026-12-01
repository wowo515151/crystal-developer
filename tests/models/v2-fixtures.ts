import { ModelAuthority, auditAxesV2, labelStatesV2, modelContent, predictionStatesV2, rolePairsV2, type Coefficients, type CriteriaV2, type HashText, type ModelApprovalV2, type NativeApprovalPins, type OutputPartitionV2, type ValidationReceiptV2 } from '../../packages/models/src/admission.ts';
import { canonical, featureContent, splitBindingV2, splitV2Content, validationRoles, type MarginalProfile, type ModelManifestV2, type PopulationV2 } from '../../packages/models/src/manifest.ts';
import { clone, fixture, makeStaticFixture } from './fixtures.ts';

/** Every population, metric, reference, parity value and coefficient here is invented synthetic software-test data. */
export async function v2Fixture(hash: HashText, profile: MarginalProfile = 'chemistry-held-out-v1',
  mutate: (manifest: ModelManifestV2, receipt: ValidationReceiptV2, coefficients: Coefficients) => void = () => {},
  mutatePin: (pin: ModelApprovalV2) => void = () => {}) {
  const old = await fixture(hash, (m, _r, c) => makeStaticFixture(m, c)), h = await hash('synthetic-v2-placeholder'),
    plan = await hash('synthetic-comparison-plan-two-procedures-no-pooling-or-outcome-choice');
  const population = (): PopulationV2 => ({ materials: 12, compositions: 10, observations: 12, groups: 2 });
  const minimum = () => ({ training: 5, selection: 5, calibration: 5, evaluation: 5 });
  const criteria: CriteriaV2 = { minimumCompositions: minimum(), minimumGroups: { training: 1, selection: 1, calibration: 1, evaluation: 1 },
    outputs: [{ id: old.manifest.outputs[0].id, unit: old.manifest.outputs[0].unit, maximumMAE: 0.5, minimumRelativeImprovement: 0.1, unavailablePenalty: 2,
      minimumReferenceAvailability: 0.8, minimumPredictionAvailability: 0.8, minimumScoringAvailability: 0.8, minimumObservedCoverage: 0.7, maximumHalfWidth: 1,
      minimumCalibrationCompositions: 9, minimumEvaluationCompositions: 9, alphaNumerator: 1, alphaDenominator: 10 }],
    resources: { maximumInitializationMs: 10, maximumInferenceMs: 5, maximumPeakBytes: 4096 } };
  const criteriaSHA256 = await hash(canonical(criteria));
  const partitions = {} as ModelManifestV2['training']['split']['partitions'];
  for (const role of validationRoles) partitions[role] = { sha256: await hash('synthetic-v2:' + profile + ':' + role), population: population() };
  const { schemaVersion: _version, training: _training, outputs: _outputs, ...common } = clone(old.manifest);
  const manifest: ModelManifestV2 = { ...common, schemaVersion: 2, id: 'model:synthetic-v2-' + profile, version: '2-synthetic',
    outputs: old.manifest.outputs.map(output => ({ ...clone(output), uncertainty: { kind: 'empirical-interval-v2', minus: 0.5, plus: 0.5,
      calibrationSHA256: partitions.calibration.sha256, nominalCoverage: 0.9, observedCoverage: 0.8, minimumCoverage: 0.7, scope: 'empirical-supported-composition' } })),
    training: { datasets: clone(old.manifest.training.datasets), split: { sha256: h, profile, procedureId: 'procedure:synthetic-' + profile,
      validationPlanSHA256: plan, criteriaSHA256, policySHA256: await hash('synthetic-v2-policy:' + profile), membershipSHA256: await hash('synthetic-membership:' + profile),
      groupDefinitionsSHA256: await hash('synthetic-implemented-keys-only'), targetMappingSHA256: await hash('synthetic-static-target-map'),
      sourceSHA256s: old.manifest.training.datasets.map(dataset => dataset.sha256), partitions } } };
  const outputPartition = (training: boolean): OutputPartitionV2 => {
    const cells = {} as OutputPartitionV2['cells'];
    for (const label of labelStatesV2) { cells[label] = {} as OutputPartitionV2['cells']['valid']; for (const prediction of predictionStatesV2) cells[label][prediction] = 0; }
    cells.valid[training ? 'unattempted' : 'predicted'] = 12;
    return { potentialObservations: 12, cells, compositions: { potential: 10, referenceComplete: 10, predictionComplete: training ? 0 : 10, scoredComplete: training ? 0 : 10 } };
  };
  const axes = {} as ValidationReceiptV2['splitAudit']['axes'];
  for (const axis of auditAxesV2) { const pairs = {} as ValidationReceiptV2['splitAudit']['axes']['material']['rolePairs']; for (const pair of rolePairsV2) pairs[pair] = 0; axes[axis] = { keysAcrossRoles: 0, rolePairs: pairs }; }
  const other = profile === 'chemistry-held-out-v1' ? axes.sourceFamily : axes.chemistry;
  other.keysAcrossRoles = 2; other.rolePairs.trainingSelection = 1; other.rolePairs.trainingEvaluation = 1;
  const receipt: ValidationReceiptV2 = { schemaVersion: 2, scope: 'synthetic-fixture', modelContentSHA256: h, coefficientsSHA256: h, featuresSHA256: h,
    splitSHA256: h, datasetSHA256s: manifest.training.datasets.map(dataset => dataset.sha256), criteriaSHA256,
    validation: clone(splitBindingV2(manifest.training.split)), criteria, splitAudit: { sha256: h, membershipSHA256: manifest.training.split.membershipSHA256,
      groupDefinitionsSHA256: manifest.training.split.groupDefinitionsSHA256, axes, actualPrototypeAudit: { status: 'unresolved', overlaps: null }, arbitraryEquivalenceAudit: { status: 'unresolved', overlaps: null } },
    population: { sourceMaterials: 53, structurallyRejectedMaterials: 2, outsideDomainMaterials: 3,
      domain: { materials: 48, compositions: 40, observations: 48, groups: 8 }, purged: { materials: 0, compositions: 0, observations: 0, groups: 0 },
      partitions: { training: population(), selection: population(), calibration: population(), evaluation: population() } },
    outputs: [{ id: manifest.outputs[0].id, unit: manifest.outputs[0].unit,
      partitions: { training: outputPartition(true), selection: outputPartition(false), calibration: outputPartition(false), evaluation: outputPartition(false) },
      calibration: { method: 'composition-max-absolute-residual-v1', interpretation: 'empirical-no-exchangeability-guarantee', usableCompositions: 10, alphaNumerator: 1, alphaDenominator: 10, rank: 10, halfWidth: 0.5 },
      evaluation: { mae: 0.1, baselineMAE: 1, intervalCoveredCompositions: 8 } }],
    equivalence: { fixtureSHA256: h, offlineRuntimeSHA256: h, browsers: ['chromium', 'firefox', 'webkit'].map(engine => ({ engine: engine as 'chromium' | 'firefox' | 'webkit',
      runtimeSHA256: h, cases: 3, featureMaxAbsError: 0, featureTolerance: 0, predictionMaxAbsError: 0, predictionTolerance: 0, initializationMs: 1, inferenceMs: 1, peakBytes: 1024 })) } };
  const coefficients = clone(old.coefficients); if (profile === 'source-family-held-out-v1') coefficients.weights[0][0] = 2;
  mutate(manifest, receipt, coefficients);
  manifest.features.sha256 = await hash(canonical(featureContent(manifest.features))); coefficients.featuresSHA256 = manifest.features.sha256;
  const coefficientText = JSON.stringify(coefficients); manifest.coefficients = { sha256: await hash(coefficientText), bytes: new TextEncoder().encode(coefficientText).length };
  manifest.training.split.sha256 = await hash(canonical(splitV2Content(manifest.training.split)));
  const { sha256: _auditHash, ...audit } = receipt.splitAudit; receipt.splitAudit.sha256 = await hash(canonical(audit));
  receipt.modelContentSHA256 = await hash(canonical(modelContent(manifest))); receipt.coefficientsSHA256 = manifest.coefficients.sha256;
  receipt.featuresSHA256 = manifest.features.sha256; receipt.splitSHA256 = manifest.training.split.sha256; receipt.datasetSHA256s = manifest.training.datasets.map(dataset => dataset.sha256);
  const receiptText = JSON.stringify(receipt); manifest.validationReceiptSHA256 = await hash(receiptText);
  const manifestText = JSON.stringify(manifest), pin: ModelApprovalV2 = { schemaVersion: 2, manifestSHA256: await hash(manifestText),
    coefficientsSHA256: manifest.coefficients.sha256, receiptSHA256: manifest.validationReceiptSHA256, scope: 'synthetic-fixture', profile: manifest.training.split.profile,
    procedureId: manifest.training.split.procedureId, validationPlanSHA256: manifest.training.split.validationPlanSHA256, criteriaSHA256: manifest.training.split.criteriaSHA256, auditSHA256: receipt.splitAudit.sha256 };
  mutatePin(pin);
  const pins: NativeApprovalPins = { models: [pin], tables: clone(old.pins.tables) }, authority = new ModelAuthority(pins, hash);
  return { manifest, receipt, coefficients, tableText: old.tableText, manifestText, coefficientText, receiptText, pins, authority,
    admit: () => authority.admit(manifestText, coefficientText, receiptText) };
}
