import { ModelAuthority, auditAxesV2, modelData, predictionValidationScope, rolePairsV2, type HashText, type ModelApprovalV2 } from '../../packages/models/src/admission.ts';
import { canonical, ModelError, parseManifest, type EmpiricalIntervalV2 } from '../../packages/models/src/manifest.ts';
import { evaluateAffine } from '../../packages/models/src/coefficients.ts';
import { prepareHypotheticalFeatures } from '../../packages/models/src/features.ts';
import { assert, clone, fixture, makeStaticFixture, rejects, staticCandidate, type Observe } from './fixtures.ts';
import { v2Fixture } from './v2-fixtures.ts';
import type { NativeFeatureServices } from './features.test.ts';

async function rejectsField(work: () => Promise<unknown>, field: string) {
  let caught = false;
  try { await work(); } catch (error) { caught = true; assert(error instanceof ModelError && error.field === field); }
  assert(caught);
}

export async function runV2PureChecks(hash: HashText, test: Observe) {
  await test('v2 chemistry profile admits only exact pinned synthetic scope and reports actual other axis overlaps', async () => {
    const f = await v2Fixture(hash), model = await f.admit(), scope = predictionValidationScope(model);
    assert(model.scope === 'synthetic-fixture' && scope?.profile === 'chemistry-held-out-v1' && scope.otherAxisOverlaps.keysAcrossRoles === 2);
    assert(scope.actualPrototypeAudit === 'unresolved' && scope.arbitraryEquivalenceAudit === 'unresolved' && scope.scientificAdmission === false && Object.isFrozen(scope.otherAxisOverlaps));
    const interval = f.manifest.outputs[0].uncertainty as EmpiricalIntervalV2;
    assert(interval.nominalCoverage === 0.9 && interval.observedCoverage === 0.8 && interval.minimumCoverage === 0.7);
  });
  await test('v2 family profile is a separate procedure artifact and source proxy claim not joint prototype validation', async () => {
    const chemistry = await v2Fixture(hash), family = await v2Fixture(hash, 'source-family-held-out-v1');
    const a = await chemistry.admit(), b = await family.admit(), scope = predictionValidationScope(b);
    assert(a.sha256 !== b.sha256 && chemistry.coefficientText !== family.coefficientText && scope?.heldOutAxis === 'source-SG-anonymous-count-proxy');
    assert(scope.otherAxisOverlaps.keysAcrossRoles === 2 && scope.procedureId !== predictionValidationScope(a)!.procedureId);
  });
  await test('v2 unapproved JSON cannot issue native model tokens', async () => {
    const f = await v2Fixture(hash), empty = new ModelAuthority({ models: [], tables: [] }, hash);
    await rejects(() => empty.admit(f.manifestText, f.coefficientText, f.receiptText), 'MODEL_NOT_ADMITTED');
  });
  await test('v1 and v2 manifest receipt pairs cannot mix', async () => {
    const old = await fixture(hash), next = await v2Fixture(hash);
    await rejects(() => old.authority.admit(old.manifestText, old.coefficientText, next.receiptText));
    await rejects(() => next.authority.admit(next.manifestText, next.coefficientText, old.receiptText));
  });
  await test('closed version branches refuse new fields in v1 and legacy grouping in v2', async () => {
    const old = await fixture(hash), next = await v2Fixture(hash);
    const v1 = clone(old.manifest); (v1.training.split as unknown as Record<string, unknown>).profile = 'chemistry-held-out-v1'; await rejects(() => parseManifest(v1));
    const v2 = clone(next.manifest); (v2.training.split as unknown as Record<string, unknown>).grouping = ['chemistry', 'prototype', 'near-duplicate']; await rejects(() => parseManifest(v2));
    const unknown = clone(next.manifest); (unknown.training.split as unknown as Record<string, unknown>).profile = 'joint-all-groups'; await rejects(() => parseManifest(unknown));
  });
  await test('actual prototype and arbitrary equivalence unknowns cannot be encoded as false zero or approved flags', async () => {
    for (const key of ['actualPrototypeAudit', 'arbitraryEquivalenceAudit'] as const) {
      const f = await v2Fixture(hash, 'chemistry-held-out-v1', (_m, r) => { (r.splitAudit[key] as unknown as Record<string, unknown>).overlaps = 0; }); await rejects(f.admit);
      const forged = await v2Fixture(hash, 'chemistry-held-out-v1', (_m, r) => { (r.splitAudit[key] as unknown as Record<string, unknown>).status = 'verified'; }); await rejects(forged.admit);
    }
  });
  await test('all mandatory implemented keys and the selected axis require zero actual role intersections', async () => {
    for (const axis of auditAxesV2.filter(axis => axis !== 'sourceFamily')) {
      const f = await v2Fixture(hash, 'chemistry-held-out-v1', (_m, r) => { r.splitAudit.axes[axis].keysAcrossRoles = 1; r.splitAudit.axes[axis].rolePairs.trainingEvaluation = 1; }); await rejects(f.admit);
    }
    const family = await v2Fixture(hash, 'source-family-held-out-v1', (_m, r) => { r.splitAudit.axes.sourceFamily.keysAcrossRoles = 1; r.splitAudit.axes.sourceFamily.rolePairs.selectionEvaluation = 1; }); await rejects(family.admit);
  });
  await test('other axis needs six bounded pair counters and cannot hide behind an omitted or inconsistent summary', async () => {
    for (const mutate of [(r: Awaited<ReturnType<typeof v2Fixture>>['receipt']) => { delete (r.splitAudit.axes.sourceFamily.rolePairs as unknown as Record<string, unknown>).trainingSelection; },
      (r: Awaited<ReturnType<typeof v2Fixture>>['receipt']) => { r.splitAudit.axes.sourceFamily.keysAcrossRoles = 0; },
      (r: Awaited<ReturnType<typeof v2Fixture>>['receipt']) => { r.splitAudit.axes.sourceFamily.rolePairs.trainingSelection = 3; }]) {
      const f = await v2Fixture(hash, 'chemistry-held-out-v1', (_m, r) => mutate(r)); await rejects(f.admit);
    }
  });
  await test('a rehashed false other axis summary cannot reuse the independently pinned audit hash', async () => {
    const original = await v2Fixture(hash), oldAudit = (original.pins.models[0] as ModelApprovalV2).auditSHA256;
    const forged = await v2Fixture(hash, 'chemistry-held-out-v1', (_m, r) => { const axis = r.splitAudit.axes.sourceFamily; axis.keysAcrossRoles = 0; axis.rolePairs.trainingSelection = axis.rolePairs.trainingEvaluation = 0; }, pin => { pin.auditSHA256 = oldAudit; });
    await rejects(forged.admit);
  });
  await test('rehashed pair unions require every role pair implied by necessarily shared keys', async () => {
    for (const profile of ['chemistry-held-out-v1', 'source-family-held-out-v1'] as const) {
      for (const pair of ['trainingEvaluation', 'calibrationEvaluation'] as const) {
        const f = await v2Fixture(hash, profile, (_m, r) => {
          const axis = profile === 'chemistry-held-out-v1' ? r.splitAudit.axes.sourceFamily : r.splitAudit.axes.chemistry;
          axis.keysAcrossRoles = 1; for (const key of rolePairsV2) axis.rolePairs[key] = 0;
          axis.rolePairs.trainingSelection = axis.rolePairs[pair] = 1;
        }); await rejectsField(f.admit, 'v2.pairUnionConsistency');
      }
      const consistent = await v2Fixture(hash, profile, (_m, r) => {
        const axis = profile === 'chemistry-held-out-v1' ? r.splitAudit.axes.sourceFamily : r.splitAudit.axes.chemistry;
        axis.keysAcrossRoles = 1; for (const key of rolePairsV2) axis.rolePairs[key] = 1;
      }); await consistent.admit();
    }
  });
  await test('source partition material composition observation and group denominators conserve independently', async () => {
    for (const mutate of [(r: Awaited<ReturnType<typeof v2Fixture>>['receipt']) => { r.population.sourceMaterials++; },
      (r: Awaited<ReturnType<typeof v2Fixture>>['receipt']) => { r.population.domain.compositions++; },
      (r: Awaited<ReturnType<typeof v2Fixture>>['receipt']) => { r.population.partitions.evaluation.observations++; },
      (r: Awaited<ReturnType<typeof v2Fixture>>['receipt']) => { r.population.domain.groups = 7; }]) {
      const f = await v2Fixture(hash, 'chemistry-held-out-v1', (_m, r) => mutate(r)); await rejects(f.admit);
    }
  });
  await test('negative fractional unsafe and nonfinite counters cannot enter a receipt', async () => {
    for (const value of [-1, 0.5, 10000001, Number.MAX_SAFE_INTEGER + 1, NaN, Infinity]) {
      const f = await v2Fixture(hash, 'chemistry-held-out-v1', (_m, r) => { r.outputs[0].partitions.evaluation.cells.valid.predicted = value; }); await rejects(f.admit);
    }
  });
  await test('plan policy membership source group and target mapping bindings are exact', async () => {
    for (const key of ['validationPlanSHA256', 'criteriaSHA256', 'policySHA256', 'membershipSHA256', 'groupDefinitionsSHA256', 'targetMappingSHA256'] as const) {
      const f = await v2Fixture(hash, 'chemistry-held-out-v1', m => { m.training.split[key] = 'c'.repeat(64); }); await rejects(f.admit);
    }
    const sources = await v2Fixture(hash, 'chemistry-held-out-v1', (m, r) => { m.training.split.sourceSHA256s = r.validation.sourceSHA256s = ['c'.repeat(64)]; }); await rejects(sources.admit);
  });
  await test('criteria payload changes cannot silently weaken an already pinned threshold', async () => {
    const f = await v2Fixture(hash, 'chemistry-held-out-v1', (_m, r) => { r.criteria.outputs[0].maximumMAE = 100; }); await rejects(f.admit, 'INTEGRITY_MISMATCH');
  });
  await test('missing labels retain the full frozen population instead of a finite only split', async () => {
    const f = await v2Fixture(hash, 'chemistry-held-out-v1', (m, r) => {
      const p = r.outputs[0].partitions.evaluation; p.cells.valid.predicted = 10; p.cells.missing.unattempted = 2;
      p.compositions.referenceComplete = p.compositions.predictionComplete = p.compositions.scoredComplete = 9;
      (m.outputs[0].uncertainty as EmpiricalIntervalV2).observedCoverage = 8 / 9;
    });
    const model = await f.admit(), receipt = modelData(model).receipt;
    assert(receipt.schemaVersion === 2 && receipt.population.partitions.evaluation.materials === 12 && receipt.outputs[0].partitions.evaluation.potentialObservations === 12);
  });
  await test('partial unknown malformed and incompatible labels cannot masquerade as fully referenced groups', async () => {
    for (const label of ['missing', 'unknown', 'malformed', 'incompatible'] as const) {
      const f = await v2Fixture(hash, 'chemistry-held-out-v1', (_m, r) => { const p = r.outputs[0].partitions.evaluation; p.cells.valid.predicted--; p.cells[label].unattempted++; }); await rejects(f.admit);
    }
  });
  await test('rehashed incomplete composition counts need distinct actual nonscored observations', async () => {
    const impossible = await v2Fixture(hash, 'chemistry-held-out-v1', (_m, r) => {
      const p = r.outputs[0].partitions.selection; p.cells.valid.predicted = 11; p.cells.missing.abstained = 1;
      p.compositions.referenceComplete = p.compositions.predictionComplete = 9; p.compositions.scoredComplete = 8;
    }); await rejectsField(impossible.admit, 'v2.compositionConservation');
    for (const referenceOnly of [true, false]) {
      const analogous = await v2Fixture(hash, 'chemistry-held-out-v1', (_m, r) => {
        const p = r.outputs[0].partitions.selection; p.cells.valid.predicted = 11;
        if (referenceOnly) { p.cells.missing.predicted = 1; p.compositions.referenceComplete = 8; }
        else { p.cells.valid.abstained = 1; p.compositions.predictionComplete = 8; }
        p.compositions.scoredComplete = 8;
      }); await rejectsField(analogous.admit, 'v2.compositionConservation');
    }
    const boundary = await v2Fixture(hash, 'chemistry-held-out-v1', (_m, r) => {
      const p = r.outputs[0].partitions.selection; p.cells.valid.predicted = 11; p.cells.missing.abstained = 1;
      p.compositions.referenceComplete = p.compositions.predictionComplete = p.compositions.scoredComplete = 9;
    }); await boundary.admit();
  });
  await test('abstention and unattempted outcomes cannot vanish from availability or become zero error', async () => {
    const f = await v2Fixture(hash, 'chemistry-held-out-v1', (_m, r) => {
      const p = r.outputs[0].partitions.evaluation; p.cells.valid.predicted = 0; p.cells.valid.abstained = 12; p.compositions.predictionComplete = p.compositions.scoredComplete = 0;
      r.outputs[0].evaluation.mae = null; r.outputs[0].evaluation.intervalCoveredCompositions = 0;
    }); await rejects(f.admit);
    const fakeMean = await v2Fixture(hash, 'chemistry-held-out-v1', (_m, r) => { r.outputs[0].evaluation.mae = null; }); await rejects(fakeMean.admit);
  });
  await test('calibration uses actual fully scored compositions and never clamps an unavailable finite rank', async () => {
    const f = await v2Fixture(hash, 'chemistry-held-out-v1', (_m, r) => {
      const p = r.outputs[0].partitions.calibration; p.cells.valid.predicted = 3; p.cells.missing.unattempted = 9;
      p.compositions.referenceComplete = p.compositions.predictionComplete = p.compositions.scoredComplete = 3;
      r.outputs[0].calibration.usableCompositions = 3; r.outputs[0].calibration.rank = 3;
    }); await rejects(f.admit);
    const pseudo = await v2Fixture(hash, 'chemistry-held-out-v1', (_m, r) => { r.outputs[0].calibration.usableCompositions = 12; }); await rejects(pseudo.admit);
  });
  await test('calibration rank alpha width and output interval share the same pinned definition', async () => {
    for (const mutate of [(r: Awaited<ReturnType<typeof v2Fixture>>['receipt']) => { r.outputs[0].calibration.rank = 9; },
      (r: Awaited<ReturnType<typeof v2Fixture>>['receipt']) => { r.outputs[0].calibration.alphaNumerator = 0; },
      (r: Awaited<ReturnType<typeof v2Fixture>>['receipt']) => { r.outputs[0].calibration.halfWidth = 0.4; }]) {
      const f = await v2Fixture(hash, 'chemistry-held-out-v1', (_m, r) => mutate(r)); await rejects(f.admit);
    }
  });
  await test('nominal observed and minimum interval coverage remain distinct and count bound', async () => {
    for (const key of ['nominalCoverage', 'observedCoverage', 'minimumCoverage'] as const) {
      const f = await v2Fixture(hash, 'chemistry-held-out-v1', m => { (m.outputs[0].uncertainty as EmpiricalIntervalV2)[key] = 0.85; }); await rejects(f.admit);
    }
  });
  await test('interval kinds cannot cross version branches or gain distribution free scope', async () => {
    const f = await v2Fixture(hash); const bad = clone(f.manifest);
    (bad.outputs[0].uncertainty as unknown as Record<string, unknown>).scope = 'distribution-free'; await rejects(() => parseManifest(bad));
    const unknown = await v2Fixture(hash, 'chemistry-held-out-v1', m => { m.outputs[0].uncertainty = { kind: 'unknown', reasons: ['Synthetic unresolved calibration'] }; }); await rejects(unknown.admit);
    const old = await fixture(hash); (old.manifest.outputs[0] as unknown as Record<string, unknown>).uncertainty = clone(f.manifest.outputs[0].uncertainty); await rejects(() => parseManifest(old.manifest));
  });
  await test('held out errors and baseline improvement remain actual admission gates', async () => {
    for (const mutate of [(r: Awaited<ReturnType<typeof v2Fixture>>['receipt']) => { r.outputs[0].evaluation.mae = 0.6; },
      (r: Awaited<ReturnType<typeof v2Fixture>>['receipt']) => { r.outputs[0].evaluation.baselineMAE = 0; },
      (r: Awaited<ReturnType<typeof v2Fixture>>['receipt']) => { r.outputs[0].evaluation.baselineMAE = 0.105; },
      (r: Awaited<ReturnType<typeof v2Fixture>>['receipt']) => { r.outputs[0].evaluation.intervalCoveredCompositions = 6; }]) {
      const f = await v2Fixture(hash, 'chemistry-held-out-v1', (_m, r) => mutate(r)); await rejects(f.admit);
    }
  });
  await test('three browser preprocessing prediction and resource evidence cannot be omitted or substituted', async () => {
    for (const mutate of [(r: Awaited<ReturnType<typeof v2Fixture>>['receipt']) => { r.equivalence.browsers.pop(); },
      (r: Awaited<ReturnType<typeof v2Fixture>>['receipt']) => { r.equivalence.browsers[1].engine = 'chromium'; },
      (r: Awaited<ReturnType<typeof v2Fixture>>['receipt']) => { r.equivalence.browsers[0].featureMaxAbsError = 1; },
      (r: Awaited<ReturnType<typeof v2Fixture>>['receipt']) => { r.equivalence.browsers[0].predictionMaxAbsError = 1; },
      (r: Awaited<ReturnType<typeof v2Fixture>>['receipt']) => { r.equivalence.browsers[0].peakBytes = null; },
      (r: Awaited<ReturnType<typeof v2Fixture>>['receipt']) => { r.equivalence.browsers[0].inferenceMs = 6; },
      (r: Awaited<ReturnType<typeof v2Fixture>>['receipt']) => { r.equivalence.browsers[0].peakBytes = 8192; }]) {
      const f = await v2Fixture(hash, 'chemistry-held-out-v1', (_m, r) => mutate(r)); await rejects(f.admit);
    }
  });
  await test('rights static context and physical output guards retain their earlier meaning', async () => {
    const rights = await v2Fixture(hash, 'chemistry-held-out-v1', m => { m.rights.coefficients = 'unknown'; }); await rejects(rights.admit, 'MODEL_NOT_ADMITTED');
    const f = await v2Fixture(hash), temperature = clone(f.manifest); temperature.domain.conditionBounds.temperatureK = { min: 0, max: 0 }; await rejects(() => parseManifest(temperature));
    const negative = clone(f.manifest); negative.outputs[0].bounds.min = -1; await rejects(() => parseManifest(negative));
    const geometry = clone(f.manifest); geometry.domain.subject = 'structure'; geometry.domain.prototypeIds = ['prototype:caller-label']; geometry.domain.geometry = ['hypothetical_unrelaxed']; await rejects(() => parseManifest(geometry));
  });
  await test('profile procedure criteria plan audit and version need explicit native approval pins', async () => {
    for (const mutate of [(p: ModelApprovalV2) => { p.profile = 'source-family-held-out-v1'; }, (p: ModelApprovalV2) => { p.procedureId = 'procedure:other'; },
      (p: ModelApprovalV2) => { p.criteriaSHA256 = 'd'.repeat(64); }, (p: ModelApprovalV2) => { p.validationPlanSHA256 = 'd'.repeat(64); }, (p: ModelApprovalV2) => { p.auditSHA256 = 'd'.repeat(64); }]) {
      const f = await v2Fixture(hash, 'chemistry-held-out-v1', () => {}, mutate); await rejects(f.admit);
    }
    const f = await v2Fixture(hash), pin = f.pins.models[0];
    const legacyPin = { manifestSHA256: pin.manifestSHA256, coefficientsSHA256: pin.coefficientsSHA256, receiptSHA256: pin.receiptSHA256, scope: pin.scope };
    const authority = new ModelAuthority({ ...f.pins, models: [legacyPin] }, hash); await rejects(() => authority.admit(f.manifestText, f.coefficientText, f.receiptText), 'MODEL_NOT_ADMITTED');
  });
  await test('cross profile weight and receipt swaps cannot reuse artifact validation', async () => {
    const a = await v2Fixture(hash), b = await v2Fixture(hash, 'source-family-held-out-v1');
    await rejects(() => a.authority.admit(a.manifestText, b.coefficientText, a.receiptText), 'INTEGRITY_MISMATCH');
    await rejects(() => a.authority.admit(a.manifestText, a.coefficientText, b.receiptText), 'INTEGRITY_MISMATCH');
  });
  await test('legacy manifests hashes and synthetic scope get no v2 defaults or scope fields', async () => {
    const f = await fixture(hash), before = canonical(f.manifest), model = await f.admit();
    assert(canonical(parseManifest(f.manifest)) === before && model.sha256 === await hash(f.manifestText) && predictionValidationScope(model) === undefined);
  });
  await test('v2 source scope snapshots and native pins cannot be mutated through fixture aliases', async () => {
    const f = await v2Fixture(hash), model = await f.admit(), scope = canonical(predictionValidationScope(model));
    f.receipt.splitAudit.axes.sourceFamily.keysAcrossRoles = 0; f.manifest.training.split.procedureId = 'procedure:rewritten';
    assert(canonical(predictionValidationScope(model)) === scope);
  });
  await test('unsafe JSON accessors duplicate keys and nonfinite declarations remain inert rejected data', async () => {
    let called = 0; const getter = { get schemaVersion() { called++; return 2; } }; await rejects(() => parseManifest(getter)); assert(called === 0);
    const f = await v2Fixture(hash); await rejects(() => f.authority.admit(f.manifestText, f.coefficientText, '{"schemaVersion":2,"schemaVersion":1}'));
    const bad = clone(f.manifest); bad.features.means[0] = NaN; await rejects(() => parseManifest(bad));
  });
}

export async function runV2FeatureChecks(hash: HashText, services: NativeFeatureServices, test: Observe) {
  await test('actual native v2 predictions surface marginal scope and bind it into the output hash', async () => {
    for (const profile of ['chemistry-held-out-v1', 'source-family-held-out-v1'] as const) {
      const f = await v2Fixture(hash, profile), model = await f.admit(), table = await f.authority.admitTable(f.tableText);
      const vector = await prepareHypotheticalFeatures(model, staticCandidate(), { contracts: services.contracts, arithmetic: services.createArithmetic() }, table); assert(vector.status === 'prepared');
      const result = (await evaluateAffine(model, [vector]))[0]; assert(result.status === 'predicted' && result.validationScope?.profile === profile && result.validationScope.actualPrototypeAudit === 'unresolved' && result.validationScope.scientificAdmission === false);
      const preimage = { modelSHA256: model.sha256, inputSHA256: vector.inputSHA256, vectorSHA256: vector.vectorSHA256, contextSHA256: vector.contextSHA256, outputs: result.outputs, validationScope: result.validationScope };
      assert(result.outputSHA256 === await hash(canonical(preimage)));
      const { validationScope: _scope, ...without } = preimage; assert(result.outputSHA256 !== await hash(canonical(without)));
      assert(result.outputs[0].value === (profile === 'chemistry-held-out-v1' ? 4 : 3) && result.outputs[0].uncertainty.kind === 'empirical-interval-v2');
    }
  });
  await test('actual native v1 prediction shape and original hash preimage stay unchanged', async () => {
    const f = await fixture(hash, (m, _r, c) => makeStaticFixture(m, c)), model = await f.admit(), table = await f.authority.admitTable(f.tableText);
    const vector = await prepareHypotheticalFeatures(model, staticCandidate(), { contracts: services.contracts, arithmetic: services.createArithmetic() }, table); assert(vector.status === 'prepared');
    const result = (await evaluateAffine(model, [vector]))[0]; assert(result.status === 'predicted' && !Object.hasOwn(result, 'validationScope'));
    assert(result.outputSHA256 === await hash(canonical({ modelSHA256: model.sha256, inputSHA256: vector.inputSHA256, vectorSHA256: vector.vectorSHA256, contextSHA256: vector.contextSHA256, outputs: result.outputs })));
  });
  await test('actual native v2 feature preparation retains static context abstention and source immutable input', async () => {
    const f = await v2Fixture(hash), model = await f.admit(), table = await f.authority.admitTable(f.tableText), input = staticCandidate(), before = canonical(input);
    const result = await prepareHypotheticalFeatures(model, { ...input, conditions: { temperatureK: 0 } }, { contracts: services.contracts, arithmetic: services.createArithmetic() }, table);
    assert(result.status === 'abstained' && result.reasons[0] === 'STATIC_TEMPERATURE_UNSUPPORTED' && canonical(input) === before);
  });
}
