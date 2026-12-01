import { ModelAuthority, type HashText } from '../../packages/models/src/admission.ts';
import { compositionDescriptorNames, compositionDescriptorProfileSHA256, compositionDescriptorValues, createCompositionDescriptorProfile, prepareCompositionDescriptors, type CompositionDescriptorProfile } from '../../packages/models/src/composition-descriptors.ts';
import { evaluateModel } from '../../packages/models/src/coefficients.ts';
import { featuresData, prepareHypotheticalFeatures, type NativeFeatures } from '../../packages/models/src/features.ts';
import { canonical, featureContent, parseManifest } from '../../packages/models/src/manifest.ts';
import { assert, clone, rejects, type Observe } from '../models/fixtures.ts';
import type { NativeFeatureServices } from '../models/features.test.ts';
import type { FractionConstructor } from '../../packages/core/src/rational.ts';
import { assertNativeProposalBatch } from '../../packages/candidates/src/proposals.ts';
import { fixture as proposalFixture, request as proposalRequest } from '../candidates/fixtures.ts';
import { bridgeCandidate, bridgeFeatures, bridgeFixture, bridgeRbfFixture } from './fixtures.ts';

interface Projection { basis: string; basisStatus: string; elements: { element: string; amount: string }[] }
export interface DescriptorParity { profileSHA256: string; featureNames: string[]; cases: { composition: Projection; values: number[] }[] }
const water = (): Projection => ({ basis: 'atom-count-ratio', basisStatus: 'exact', elements: [{ element: 'H', amount: '2' }, { element: 'O', amount: '1' }] });
const close = (actual: number, expected: number) => assert(Number.isFinite(actual) && Math.abs(actual - expected) <= 2e-13 * Math.max(1, Math.abs(expected)));
export async function runDescriptorBridgePureChecks(hash: HashText, test: Observe) {
  await test('descriptor bridge binds exact accepted profile and complete named order through existing features content', async () => {
    for (const version of [1, 2] as const) {
      const f = await bridgeFixture(hash, version), parsed = parseManifest(f.manifest); await f.admit();
      assert(parsed.features.tableSHA256 === null && parsed.features.compositionProfileSHA256 === compositionDescriptorProfileSHA256);
      assert(canonical(parsed.features.specs.map(spec => 'field' in spec ? spec.field : undefined)) === canonical(compositionDescriptorNames));
      assert(parsed.features.sha256 === await hash(canonical(featureContent(parsed.features))));
    }
  });
  await test('closed descriptor profile names order units and presence reject malformed manifests', async () => {
    const f = await bridgeFixture(hash);
    for (const change of ['missing-profile', 'wrong-profile', 'missing-field', 'reordered-field', 'wrong-unit', 'unknown-field', 'guest-field', 'duplicate-field']) {
      const m = clone(f.manifest);
      if (change === 'missing-profile') delete m.features.compositionProfileSHA256;
      if (change === 'wrong-profile') m.features.compositionProfileSHA256 = 'a'.repeat(64);
      if (change === 'missing-field') { m.features.specs.pop(); m.features.means.pop(); m.features.scales.pop(); m.domain.featureBounds.pop(); }
      if (change === 'reordered-field') [m.features.specs[0], m.features.specs[1]] = [m.features.specs[1], m.features.specs[0]];
      if (change === 'wrong-unit') (m.features.specs[0] as unknown as { unit: string }).unit = 'kg';
      if (change === 'unknown-field') (m.features.specs[0] as { field: string }).field = 'atomic-mass';
      if (change === 'guest-field') (m.features.specs[0] as unknown as Record<string, unknown>).profile = true;
      if (change === 'duplicate-field') (m.features.specs[1] as { field: string }).field = 'count-elements';
      await rejects(() => parseManifest(m));
    }
    const legacy = clone(f.manifest); legacy.features.specs = [{ id: 'temperature', kind: 'condition', field: 'temperatureK', unit: 'K' }];
    await rejects(() => parseManifest(legacy));
  });
  await test('descriptor feature and normalization changes cannot reuse original model or coefficient owner pins', async () => {
    const f = await bridgeFixture(hash), changed = clone(f.manifest); changed.features.means[0] += 1;
    assert(await hash(canonical(featureContent(changed.features))) !== f.manifest.features.sha256);
    await rejects(() => f.authority.admit(JSON.stringify(changed), f.coefficientText, f.receiptText), 'MODEL_NOT_ADMITTED');
    await rejects(() => new ModelAuthority({ models: [], tables: [] }, hash).admit(f.manifestText, f.coefficientText, f.receiptText), 'MODEL_NOT_ADMITTED');
  });
  await test('existing explicit condition features remain available after accepted thirteen descriptor fields', async () => {
    const f = await bridgeFixture(hash, 1, (m, c) => { bridgeFeatures(m, true); c.weights[0].push(2); });
    assert(parseManifest(f.manifest).features.specs.length === 14); await f.admit();
  });
}
export async function runDescriptorBridgeNativeChecks(hash: HashText, elementText: string, services: NativeFeatureServices & { Fraction: FractionConstructor }, parity: DescriptorParity, test: Observe) {
  const profile = await createCompositionDescriptorProfile(elementText, hash);
  assert(parity.profileSHA256 === compositionDescriptorProfileSHA256 && canonical(parity.featureNames) === canonical(compositionDescriptorNames) && parity.cases.length === 9);
  const nativeServices = () => ({ contracts: services.contracts, arithmetic: services.createArithmetic(), compositionDescriptorProfile: profile });
  for (const version of [1, 2] as const) await test('actual native v' + version + ' descriptor bridge equals all thirteen accepted Python native profile coordinates', async () => {
    const f = await bridgeFixture(hash, version, m => { m.domain.elements = JSON.parse(elementText).enum as string[]; }), model = await f.admit(), before = canonical(f.manifest.features);
    for (const row of parity.cases) {
      const input = bridgeCandidate(row.composition), vector = await prepareHypotheticalFeatures(model, input, nativeServices()); assert(vector.status === 'prepared');
      const values = featuresData(model, vector).values; assert(values.length === 13);
      row.values.forEach((value, i) => close(values[i], (value - f.manifest.features.means[i]) / f.manifest.features.scales[i]));
      const direct = compositionDescriptorValues(profile, prepareCompositionDescriptors(profile, row.composition));
      const expected = direct.map((value, i) => (value - f.manifest.features.means[i]) / f.manifest.features.scales[i]);
      assert(canonical(values) === canonical(expected) && vector.vectorSHA256 === await hash(canonical(expected)));
      assert(!Object.hasOwn(vector, 'values') && !Object.hasOwn(vector, 'compositionDescriptorProfile') && vector.geometry === 'not_used');
      const result = (await evaluateModel(model, [vector]))[0]; assert(result.status === 'predicted' && result.scope === 'synthetic-fixture');
      assert(result.outputs[0].value === 10 + 0.1 * expected[7] && result.outputs[0].unit === 'kg/m3');
    }
    assert(canonical(f.manifest.features) === before);
  });
  await test('actual normalization makes proportional rational and reordered compositions exactly descriptor equivalent', async () => {
    const f = await bridgeFixture(hash), model = await f.admit(); const hashes: string[] = [];
    for (const projection of [water(), { ...water(), elements: [{ element: 'O', amount: '2' }, { element: 'H', amount: '4' }] },
      { ...water(), elements: [{ element: 'O', amount: '2/8' }, { element: 'H', amount: '4/8' }] }]) {
      const result = await prepareHypotheticalFeatures(model, bridgeCandidate(projection), nativeServices()); assert(result.status === 'prepared'); hashes.push(result.vectorSHA256);
    }
    assert(new Set(hashes).size === 1);
  });
  await test('actual native whole site generated candidates feed descriptor bridge with original exact site count basis and lineage', async () => {
    const proposals = await proposalFixture({ contracts: services.contracts, hash, Fraction: services.Fraction, yieldControl: async () => {} });
    const prototype = await proposals.admit(), batch = await proposals.authority.generate(prototype, proposalRequest());
    assertNativeProposalBatch(proposals.authority, batch);
    assert(batch.candidates.length === 3 && batch.accounting.unchangedSource === 1 && batch.accounting.stop === 'complete');
    const f = await bridgeFixture(hash, 1, m => { m.domain.elements = ['Na', 'K', 'Cl', 'Br']; }), model = await f.admit();
    for (const candidate of batch.candidates) {
      const original = canonical(candidate), input = { composition: candidate.composition, phase: candidate.phase, structure: candidate.structure,
        conditions: {}, context: clone(f.manifest.domain.context) };
      assert(candidate.composition.basis === 'fully expanded ordered cell site counts' && candidate.composition.basisStatus === 'exact');
      assert(candidate.id !== proposals.parent.id && candidate.composition.id !== proposals.parent.composition.id && candidate.geometryStatus === 'hypothetical_unrelaxed');
      const vector = await prepareHypotheticalFeatures(model, input, nativeServices()); assert(vector.status === 'prepared');
      const direct = compositionDescriptorValues(profile, prepareCompositionDescriptors(profile, { basis: 'atom-count-ratio', basisStatus: 'exact', elements: candidate.composition.elements }));
      const expected = direct.map((value, i) => (value - f.manifest.features.means[i]) / f.manifest.features.scales[i]);
      assert(canonical(featuresData(model, vector).values) === canonical(expected) && vector.vectorSHA256 === await hash(canonical(expected)) && vector.inputSHA256 === await hash(canonical(input)));
      assert(vector.geometry === 'not_used' && vector.warnings.includes('COMPOSITION_ONLY_NO_POLYMORPH_OR_MICROSTRUCTURE_RESOLUTION'));
      const result = (await evaluateModel(model, [vector]))[0]; assert(result.status === 'predicted' && result.subject.id === candidate.composition.id && result.scope === 'synthetic-fixture');
      assert(canonical(candidate) === original && candidate.inheritedProperties.length === 0 && candidate.referenceComparison === 'not-performed');
    }
  });
  await test('missing profile abstains while copied profiles and wire profile or vector flags reject', async () => {
    const f = await bridgeFixture(hash), model = await f.admit(), input = bridgeCandidate(water());
    const missing = await prepareHypotheticalFeatures(model, input, { contracts: services.contracts, arithmetic: services.createArithmetic() }); assert(missing.status === 'abstained' && missing.reasons[0] === 'COMPOSITION_DESCRIPTOR_PROFILE_REQUIRED');
    await rejects(() => prepareHypotheticalFeatures(model, input, { ...nativeServices(), compositionDescriptorProfile: { ...profile } as CompositionDescriptorProfile }));
    for (const extra of [{ profileSHA256: profile.sha256 }, { compositionDescriptorProfile: profile }, { values: Array(13).fill(0) }]) await rejects(() => prepareHypotheticalFeatures(model, { ...input, ...extra }, nativeServices()));
    const vector = await prepareHypotheticalFeatures(model, input, nativeServices()); assert(vector.status === 'prepared'); await rejects(() => evaluateModel(model, [{ ...vector } as NativeFeatures]), 'MODEL_NOT_ADMITTED');
  });
  await test('actual malformed compositions reject and unresolved or unsupported bases abstain before descriptors', async () => {
    const f = await bridgeFixture(hash), model = await f.admit();
    for (const changed of [{ elements: [{ element: 'H', amount: '0' }] }, { elements: [{ element: 'H', amount: '-1' }] }, { elements: [{ element: 'H', amount: '1.5' }] },
      { elements: [{ element: 'Xx', amount: '1' }] }, { elements: [{ element: 'H', amount: '1' }, { element: 'H', amount: '2' }] }]) await rejects(() => prepareHypotheticalFeatures(model, bridgeCandidate({ ...water(), ...changed }), nativeServices()));
    const badProvenance = bridgeCandidate(water()); await rejects(() => prepareHypotheticalFeatures(model, { ...badProvenance, composition: { ...badProvenance.composition, provenance: {} } }, nativeServices()));
    for (const basisStatus of ['unknown', 'approximate']) { const result = await prepareHypotheticalFeatures(model, bridgeCandidate({ ...water(), basisStatus }), nativeServices()); assert(result.status === 'abstained' && result.reasons[0] === 'COMPOSITION_BASIS_UNRESOLVED'); }
    for (const basis of ['formula-unit', 'mass-fraction', 'unknown', 'explicit nominal proportions']) {
      const unsupported = await prepareHypotheticalFeatures(model, bridgeCandidate({ ...water(), basis }), nativeServices()); assert(unsupported.status === 'abstained' && unsupported.reasons[0] === 'COMPOSITION_DESCRIPTOR_BASIS_UNSUPPORTED');
    }
  });
  await test('descriptor bridge retains chemistry bounds static temperature and context abstention semantics', async () => {
    const f = await bridgeFixture(hash), model = await f.admit(), input = bridgeCandidate(water());
    for (const changed of [{ conditions: { temperatureK: 300 } }, { context: {} }, { context: { ...input.context, form: 'other' } }, { context: { ...input.context, direction: 'x' } }]) assert((await prepareHypotheticalFeatures(model, { ...input, ...changed }, nativeServices())).status === 'abstained');
    const other = await prepareHypotheticalFeatures(model, bridgeCandidate({ ...water(), elements: [{ element: 'Fe', amount: '1' }] }), nativeServices()); assert(other.status === 'abstained' && other.reasons[0] === 'CHEMISTRY_OUT_OF_DOMAIN');
    const bounded = await bridgeFixture(hash, 1, m => { m.domain.featureBounds[0].max = 1; }), bm = await bounded.admit(), out = await prepareHypotheticalFeatures(bm, input, nativeServices()); assert(out.status === 'abstained' && out.reasons[0] === 'FEATURE_OUT_OF_DOMAIN');
  });
  await test('explicit temperature remains independent alongside complete fixed composition descriptor profile', async () => {
    const f = await bridgeFixture(hash, 1, (m, c) => { bridgeFeatures(m, true); c.weights[0].push(2); }), model = await f.admit();
    const input = bridgeCandidate(water()); const { thermodynamicTreatment: _static, ...context } = input.context;
    const prepare = (temperatureK: number) => prepareHypotheticalFeatures(model, { ...input, conditions: { temperatureK }, context }, nativeServices());
    const a = await prepare(300), b = await prepare(310); assert(a.status === 'prepared' && b.status === 'prepared');
    assert(canonical(featuresData(model, a).values.slice(0, 13)) === canonical(featuresData(model, b).values.slice(0, 13)));
    assert(featuresData(model, a).values[13] === 0 && featuresData(model, b).values[13] === 1);
    const pa = (await evaluateModel(model, [a]))[0], pb = (await evaluateModel(model, [b]))[0]; assert(pa.status === 'predicted' && pb.status === 'predicted' && pb.outputs[0].value - pa.outputs[0].value === 2);
    assert((await prepare(311)).status === 'abstained');
  });
  await test('existing native RBF envelope consumes descriptor bridge without another input normalization', async () => {
    const f = await bridgeRbfFixture(hash), model = await f.admit(), vector = await prepareHypotheticalFeatures(model, bridgeCandidate(water()), nativeServices()); assert(vector.status === 'prepared');
    const direct = compositionDescriptorValues(profile, prepareCompositionDescriptors(profile, water())).map((v, i) => (v - f.manifest.features.means[i]) / f.manifest.features.scales[i]);
    assert(canonical(featuresData(model, vector).values) === canonical(direct));
    const result = (await evaluateModel(model, [vector]))[0]; assert(result.status === 'predicted' && result.deployment?.sourceModelSHA256 === f.coefficients.sourceModelSHA256 && result.scope === 'synthetic-fixture');
  });
}
