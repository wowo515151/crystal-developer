import { ModelAuthority, modelData, type AdmittedModel, type HashText } from '../../packages/models/src/admission.ts';
import { evaluateAffine, evaluateModel } from '../../packages/models/src/coefficients.ts';
import { featuresData, prepareHypotheticalFeatures, type NativeFeatures } from '../../packages/models/src/features.ts';
import { canonical, decode, parseManifest, type AnyModelManifest } from '../../packages/models/src/manifest.ts';
import { isNativeRbf, nativeRbfWork, parseNativeRbf, type NativeRbfCoefficients } from '../../packages/models/src/native-rbf.ts';
import { evaluateRbf, evaluateStandardizedRbf, parseRbf, type NumericalRbfModel } from '../../packages/models/src/rbf.ts';
import { assert, candidate, clone, rejects, staticCandidate, type Observe } from '../models/fixtures.ts';
import type { NativeFeatureServices } from '../models/features.test.ts';
import { nativeFixture, numericalModel } from './fixtures.ts';

interface Tolerance { absolute: number; relative: number }
export interface Tolerances { feature: Tolerance; basis: Tolerance; prediction: Tolerance }
interface Oracle { raw: number[]; standardized: string[]; basis: string[]; value: string }
export interface OracleFixtures { schemaVersion: 1; models: { v1: NumericalRbfModel; v2: NumericalRbfModel }; cases: { v1: Oracle[]; v2: Oracle[] }; outside: { v1: number[][]; v2: number[][] } }
function close(actual: number, expectedText: string, tolerance: Tolerance) {
  const expected = Number(expectedText); assert(Number.isFinite(actual) && Number.isFinite(expected)
    && Math.abs(actual - expected) <= tolerance.absolute + tolerance.relative * Math.abs(expected));
}
export async function runNativeRbfPureChecks(hash: HashText, test: Observe) {
  await test('native v1 and v2 RBF admission retains opaque authority and frozen numerical source declarations', async () => {
    for (const version of [1, 2] as const) {
      const f = await nativeFixture(hash, version), token = await f.admit(), native = modelData(token);
      assert(token.scope === 'synthetic-fixture' && native.manifest.schemaVersion === version && isNativeRbf(native.coefficients));
      assert(Object.isFrozen(native.coefficients.model.affine.weights) && native.coefficients.sourceModelSHA256 === await hash(canonical(native.coefficients.model)));
      assert(native.coefficients.model.scope === 'synthetic-numerical-foundation' && native.manifest.outputs[0].unit === 'kg/m3');
      await rejects(() => evaluateModel({ ...token } as AdmittedModel, []), 'MODEL_NOT_ADMITTED');
    }
  });
  await test('numerical parsing cannot grant native approval and affine evaluation cannot alias native RBF', async () => {
    const f = await nativeFixture(hash), token = await f.admit(); parseRbf(f.coefficients.model);
    await rejects(() => new ModelAuthority({ models: [], tables: [] }, hash).admit(f.manifestText, f.coefficientText, f.receiptText), 'MODEL_NOT_ADMITTED');
    await rejects(() => evaluateAffine(token, []), 'UNSUPPORTED_MODEL');
    await rejects(() => parseManifest({ ...f.manifest, format: 'rbf-landmark-f64-v1' }), 'UNSUPPORTED_MODEL');
  });
  await test('native coefficient envelope is closed with exact normalizers support dimensions outputs and source hash', async () => {
    const mutations: ((m: AnyModelManifest, c: NativeRbfCoefficients) => void)[] = [
      (_m, c) => { (c as unknown as Record<string, unknown>).expression = 'return 0'; },
      (_m, c) => { c.outputIds = ['wrong']; },
      (_m, c) => { c.model.input.means[0] += 1; }, (_m, c) => { c.model.input.scales[0] *= 2; },
      (_m, c) => { c.model.input.supportBounds[0].min -= 1; }, (_m, c) => { c.model.output.maximum += 1; },
      (_m, c) => { c.model.input.dimensions = 1; }, (_m, c) => { c.model.kernel.centres[0].push(0); },
      (_m, c) => { c.model.kernel.centres[1] = clone(c.model.kernel.centres[0]); },
      (_m, c) => { c.model.kernel.width = 0; }, (_m, c) => { c.model.kernel.width = 1e7; },
      (_m, c) => { c.model.affine.scales[0] = 0; }, (_m, c) => { c.model.affine.weights.pop(); },
      (_m, c) => { c.model.kernel.centres[0][0] = 3; },
      (_m, c) => { c.model.training.vectorSHA256 = 'invalid'; },
      (m, _c) => { m.outputs[0].unit = 'Pa'; },
    ];
    for (const mutate of mutations) { const bad = await nativeFixture(hash, 1, mutate); await rejects(() => bad.admit()); }
    const f = await nativeFixture(hash), changed = clone(f.coefficients); changed.sourceModelSHA256 = 'd'.repeat(64);
    // Exact old owner pins cannot be reused even for a syntactically valid altered body.
    await rejects(() => f.authority.admit(f.manifestText, JSON.stringify(changed), f.receiptText), 'INTEGRITY_MISMATCH');
    await rejects(() => decode('{"schemaVersion":1,"schemaVersion":1}', 131072));
    await rejects(() => parseNativeRbf({ ...f.coefficients, featuresSHA256: 'd'.repeat(64) }, f.manifest));
  });
  await test('closed source-model hash is independently recomputed after exact owner binding', async () => {
    const hashWithBadSource: HashText = async text => text.startsWith('{"affine":') ? 'e'.repeat(64) : hash(text);
    const f = await nativeFixture(hash);
    await rejects(() => new ModelAuthority(f.pins, hashWithBadSource).admit(f.manifestText, f.coefficientText, f.receiptText), 'INTEGRITY_MISMATCH');
  });
  await test('finite standardized evaluation uses both frozen stages exactly once and bounds work', () => {
    const m = numericalModel(), before = canonical(m), raw = [4, 300], scaled = [1, 0], a = evaluateRbf(m, raw), b = evaluateStandardizedRbf(m, scaled);
    assert(a.status === 'evaluated' && b.status === 'evaluated' && a.value === b.value && canonical(a.basis) === canonical(b.basis));
    assert(canonical(m) === before && nativeRbfWork(m) === 8);
    assert(evaluateStandardizedRbf(m, [2.000001, 0]).status === 'abstained');
  });
  await test('maximum finite dimensions landmarks and basis guards reject excess without expanding workload', async () => {
    const m = numericalModel(); m.input = { dimensions: 32, means: Array(32).fill(0), scales: Array(32).fill(1), supportBounds: Array.from({ length: 32 }, () => ({ min: 0, max: 1 })) };
    m.kernel.centres = Array.from({ length: 16 }, (_, i) => Array(32).fill(i / 15)); m.affine = { means: Array(16).fill(0), scales: Array(16).fill(1), weights: Array(16).fill(0), intercept: 10 };
    m.training.rows = 16; m.training.uniqueVectors = 16; m.training.requestedLandmarks = 16;
    assert(evaluateStandardizedRbf(m, Array(32).fill(0.5)).status === 'evaluated' && nativeRbfWork(m) === 544);
    const excess = clone(m); excess.kernel.centres.push(Array(32).fill(0.5)); await rejects(() => parseRbf(excess));
    await rejects(() => evaluateStandardizedRbf(m, Array(33).fill(0))); await rejects(() => evaluateStandardizedRbf(m, Array(32).fill(Infinity)));
  });
  await test('basis underflow may be numerical zero while affine and declared output failures abstain', () => {
    const m = numericalModel(); m.kernel.width = 1e-6;
    const legal = evaluateStandardizedRbf(m, [1, 0]); assert(legal.status === 'evaluated' && legal.basis.every(value => value === 0));
    m.affine.means[0] = 1e-300; m.affine.scales[0] = 1e100; assert(evaluateStandardizedRbf(m, [1, 0]).status === 'abstained');
    const bad = numericalModel(); bad.affine.intercept = 1e100; assert(evaluateStandardizedRbf(bad, [1, 0]).status === 'abstained');
  });
}
export async function runNativeRbfParityChecks(data: OracleFixtures, tolerances: Tolerances, test: Observe) {
  assert(data.schemaVersion === 1);
  for (const key of ['v1', 'v2'] as const) await test('independent Decimal90 ' + key + ' raw and standardized deployment algebra matches frozen tolerances', () => {
    const model = data.models[key]; assert(canonical(model) === canonical(numericalModel(key === 'v1' ? 2 : 1)));
    for (const row of data.cases[key]) {
      const standardized = row.raw.map((value, i) => (value - model.input.means[i]) / model.input.scales[i]);
      standardized.forEach((value, i) => close(value, row.standardized[i], tolerances.feature));
      const a = evaluateRbf(model, row.raw), b = evaluateStandardizedRbf(model, standardized); assert(a.status === 'evaluated' && b.status === 'evaluated');
      a.basis.forEach((value, i) => close(value, row.basis[i], tolerances.basis)); close(a.value, row.value, tolerances.prediction); close(b.value, row.value, tolerances.prediction);
    }
    for (const raw of data.outside[key]) assert(evaluateRbf(model, raw).status === 'abstained');
  });
}
export async function runNativeRbfFeatureChecks(hash: HashText, services: NativeFeatureServices, data: OracleFixtures, tolerances: Tolerances, test: Observe) {
  for (const version of [1, 2] as const) await test('actual opaque native v' + version + ' feature preparation and inference matches independent Decimal90 lineage', async () => {
    const f = await nativeFixture(hash, version), model = await f.admit(), table = await f.authority.admitTable(f.tableText), before = canonical(f.coefficients);
    for (const [index, row] of data.cases[version === 1 ? 'v1' : 'v2'].entries()) {
      const input = version === 1 ? candidate() : staticCandidate();
      if (index === 1) input.composition.elements[0].amount = '3';
      if (index >= 2) input.composition.elements = [input.composition.elements[index === 2 ? 0 : 1]];
      if (version === 1) input.conditions = { temperatureK: row.raw[1] };
      const vector = await prepareHypotheticalFeatures(model, input, { contracts: services.contracts, arithmetic: services.createArithmetic() }, table); assert(vector.status === 'prepared');
      featuresData(model, vector).values.forEach((value, i) => close(value, row.standardized[i], tolerances.feature));
      const result = (await evaluateModel(model, [vector]))[0]; assert(result.status === 'predicted' && result.scope === 'synthetic-fixture');
      close(result.outputs[0].value, row.value, tolerances.prediction);
      assert(result.outputs[0].unit === 'kg/m3' && result.deployment?.sourceModelSHA256 === f.coefficients.sourceModelSHA256
        && result.deployment.validationReceiptSHA256 === f.manifest.validationReceiptSHA256 && result.deployment.trainingVectorSHA256 === 'a'.repeat(64)
        && result.deployment.trainingFittingSHA256 === 'b'.repeat(64) && result.deployment.trainingStatus === 'declarations-bound-not-independently-audited');
      assert(result.outputSHA256 === await hash(canonical({ modelSHA256: model.sha256, inputSHA256: vector.inputSHA256, vectorSHA256: vector.vectorSHA256,
        contextSHA256: vector.contextSHA256, outputs: result.outputs, ...(result.validationScope ? { validationScope: result.validationScope } : {}), deployment: result.deployment })));
      if (version === 2) assert(result.validationScope?.scientificAdmission === false && result.validationScope.actualPrototypeAudit === 'unresolved');
      await rejects(() => evaluateModel(model, [{ ...vector } as NativeFeatures]), 'MODEL_NOT_ADMITTED');
      await rejects(async () => evaluateModel(await f.admit(), [vector]), 'MODEL_NOT_ADMITTED');
      await rejects(() => evaluateModel(model, []), 'RESOURCE_LIMIT');
      await rejects(() => evaluateModel(model, Array.from({ length: 17 }, () => vector)), 'RESOURCE_LIMIT');
      await rejects(() => evaluateModel(model, [vector], { expression: '0' } as unknown as { maxWork: number }));
      await rejects(() => evaluateModel(model, [vector], { maxWork: version === 1 ? 7 : 5 }), 'RESOURCE_LIMIT');
      assert((await evaluateModel(model, [vector], { maxWork: version === 1 ? 8 : 6 }))[0].status === 'predicted');
      const controller = new AbortController(); controller.abort(); assert((await evaluateModel(model, [vector], { signal: controller.signal }))[0].status === 'abstained');
    }
    assert(canonical(f.coefficients) === before);
  });
  await test('native RBF required conditions context chemistry support and geometry abstain through existing preparation', async () => {
    const f = await nativeFixture(hash), m = await f.admit(), table = await f.authority.admitTable(f.tableText);
    const prepare = (input: unknown) => prepareHypotheticalFeatures(m, input, { contracts: services.contracts, arithmetic: services.createArithmetic() }, table);
    for (const input of [{ ...candidate(), conditions: {} }, { ...candidate(), conditions: { temperatureK: 311 } }, { ...candidate(), context: {} },
      { ...candidate(), conditions: { temperatureK: 300, pressurePa: 1 } }]) assert((await prepare(input)).status === 'abstained');
    const other = candidate(); other.composition.elements[0].element = 'Na'; assert((await prepare(other)).status === 'abstained');
    const constrained = await nativeFixture(hash, 1, (manifest, c) => { manifest.domain.featureBounds[0].max = 3; c.model.input.supportBounds[0].max = 3; c.model.kernel.centres[1][0] = 0.5; }), cm = await constrained.admit(), ct = await constrained.authority.admitTable(constrained.tableText);
    assert((await prepareHypotheticalFeatures(cm, candidate(), { contracts: services.contracts, arithmetic: services.createArithmetic() }, ct)).status === 'abstained');
    for (const mode of ['underflow', 'magnitude'] as const) {
      const g = await nativeFixture(hash, 1, (manifest, c, descriptorTable) => {
        manifest.features.means[0] = 0; manifest.features.scales[0] = mode === 'underflow' ? 1e100 : 1e-100;
        manifest.domain.featureBounds[0] = mode === 'underflow' ? { min: 0, max: 1e-300 } : { min: 0, max: 6 };
        c.model.input.means[0] = manifest.features.means[0]; c.model.input.scales[0] = manifest.features.scales[0]; c.model.input.supportBounds[0] = clone(manifest.domain.featureBounds[0]);
        c.model.kernel.centres[1][0] = 0;
        if (mode === 'underflow') descriptorTable.elements.forEach(row => { row.values[0] = 1e-300; });
      }), gm = await g.admit(), gt = await g.authority.admitTable(g.tableText), result = await prepareHypotheticalFeatures(gm, candidate(), { contracts: services.contracts, arithmetic: services.createArithmetic() }, gt);
      assert(result.status === 'abstained' && result.reasons[0] === 'FEATURE_NUMERIC_RANGE');
    }
    await rejects(() => prepare({ ...candidate(), geometry: 'dft_relaxed' }));
  });
  await test('native RBF output range abstains without clipping and late cancellation discards hashed prediction', async () => {
    const f = await nativeFixture(hash, 1, (_manifest, c) => { c.model.affine.intercept = 1e100; }), m = await f.admit(), t = await f.authority.admitTable(f.tableText), v = await prepareHypotheticalFeatures(m, candidate(), { contracts: services.contracts, arithmetic: services.createArithmetic() }, t); assert(v.status === 'prepared');
    assert((await evaluateModel(m, [v]))[0].status === 'abstained');
    const controller = new AbortController(); let armed = false;
    const gated: HashText = async text => { const h = await hash(text); if (armed && text.startsWith('{"contextSHA256":')) controller.abort(); return h; };
    const g = await nativeFixture(gated), gm = await g.admit(), gt = await g.authority.admitTable(g.tableText), gv = await prepareHypotheticalFeatures(gm, candidate(), { contracts: services.contracts, arithmetic: services.createArithmetic() }, gt); assert(gv.status === 'prepared'); armed = true;
    const result = (await evaluateModel(gm, [gv], { signal: controller.signal }))[0]; assert(controller.signal.aborted && result.status === 'abstained' && result.reasons[0] === 'CANCELLED');
  });
}
