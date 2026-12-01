import { canonical } from '../../packages/imports/src/json.ts';
import { ceramicLimits, ceramicStaticTreatment, deriveEquilibriumDensity, deriveIsotropicElasticity, type CeramicContext, type HashText } from '../../packages/ceramics/src/elastic.ts';
export type Observe = (name: string, work: () => void | Promise<void>) => Promise<void>;
function assert(value: unknown): asserts value { if (!value) { const error = new Error(); Object.assign(error, { code: 'CERAMIC_FIXTURE_ASSERTION' }); throw error; } }
async function rejects(work: () => unknown | Promise<unknown>, code?: string) { let caught = false; try { await work(); } catch (error) { caught = true; if (code) assert(error && typeof error === 'object' && 'code' in error && error.code === code); } assert(caught); }
function clone<T>(value: T): T { return JSON.parse(JSON.stringify(value)) as T; }
function context(averaging: CeramicContext['averaging'] = 'isotropic'): CeramicContext {
  return { subject: { kind: 'composition', id: 'composition:synthetic-reference' }, method: { id: 'method:synthetic-static', version: '1' },
    thermodynamic: { kind: ceramicStaticTreatment }, form: 'declared-synthetic-bulk', averaging };
}
interface TermFixture { id: string; version: string; status: 'known' | 'unknown'; value: number | null; unit: string; context?: CeramicContext | null;
  provenance: { origin: string; sourceId: string; sourceVersion: string; sourceSHA256: string }; volumeState?: string; uncertainty?: unknown; reasons?: string[] }
function term(id: string, value: number, unit: string, declaredContext = context()): TermFixture {
  return { id: 'input:' + id, version: 'synthetic-1', status: 'known', value, unit, context: clone(declaredContext),
    provenance: { origin: 'synthetic-fixture', sourceId: 'source:hand-oracle', sourceVersion: '1', sourceSHA256: 'a'.repeat(64) } };
}
function elastic() { return { schemaVersion: 1, bulk: term('bulk', 100e9, 'Pa'), shear: term('shear', 60e9, 'Pa'), density: term('density', 4000, 'kg/m3') }; }
function density() { return { schemaVersion: 1, massPerAtom: term('mass', 5e-26, 'kg/atom', context('not-applicable')),
  equilibriumVolume: { ...term('volume', 10, 'angstrom^3/atom', context('not-applicable')), volumeState: 'equilibrium' } }; }
async function elasticWithDerivedDensity(hash: HashText) {
  const source = await deriveEquilibriumDensity(density(), hash); assert(source.values.density.status === 'known');
  const raw = elastic(); raw.bulk.context!.averaging = raw.shear.context!.averaging = 'hill';
  raw.density.value = source.values.density.value; raw.density.context = clone(source.values.density.context);
  raw.density.provenance.sourceId = 'source:derived-density'; raw.density.provenance.sourceSHA256 = source.outputSHA256;
  return { raw, source };
}
interface References { schema: number; scope: string; relativeTolerance: number; elastic: { id: string; bulkPa: number; shearPa: number; densityKgM3: number; youngPa: string; poisson: string; specific: string }[];
  density: { id: string; massKgAtom: number; volumeA3Atom: number; densityKgM3: string }[] }
export async function runCeramicChecks(hash: HashText, rawReferences: unknown, test: Observe) {
  const references = rawReferences as References;
  assert(references.schema === 1 && references.scope === 'synthetic-analytic-oracles-only; no measured ceramic benchmark' && references.relativeTolerance === 1e-12 && references.elastic.length === 6 && references.density.length === 4);
  const close = (actual: number | null, expectedText: string) => { const expected = Number(expectedText); assert(actual !== null && Number.isFinite(actual) && Number.isFinite(expected)); assert(expected === 0 ? Math.abs(actual) <= 1e-14 : Math.abs(actual / expected - 1) <= references.relativeTolerance); };
  for (const reference of references.elastic) await test('analytic elastic ' + reference.id, async () => {
    const raw = elastic(); raw.bulk.value = reference.bulkPa; raw.shear.value = reference.shearPa; raw.density.value = reference.densityKgM3;
    const result = await deriveIsotropicElasticity(raw, hash); assert(Object.values(result.values).every(value => value.status === 'known'));
    close(result.values.youngModulus.value, reference.youngPa); close(result.values.poissonRatio.value, reference.poisson); close(result.values.specificStiffness.value, reference.specific);
  });
  for (const reference of references.density) await test('analytic density ' + reference.id, async () => {
    const raw = density(); raw.massPerAtom.value = reference.massKgAtom; raw.equilibriumVolume.value = reference.volumeA3Atom;
    const result = await deriveEquilibriumDensity(raw, hash); assert(result.values.density.status === 'known'); close(result.values.density.value, reference.densityKgM3);
  });
  await test('static declarations omit temperature and all product science qualifications remain false', async () => {
    const raw = elastic(), before = canonical(raw), result = await deriveIsotropicElasticity(raw, hash);
    assert(canonical(raw) === before && result.values.youngModulus.context?.thermodynamic?.kind === ceramicStaticTreatment);
    assert(!Object.hasOwn(result.values.youngModulus.context!.thermodynamic!, 'temperatureK') && Object.values(result.qualifications).every(value => value === false));
  });
  await test('exact temperature compatibility uses no tolerance or invented static zero kelvin', async () => {
    const raw = elastic(); for (const input of [raw.bulk, raw.shear, raw.density]) input.context!.thermodynamic = { kind: 'temperature-dependent', temperatureK: 300 };
    assert((await deriveIsotropicElasticity(raw, hash)).values.youngModulus.status === 'known');
    raw.shear.context!.thermodynamic = { kind: 'temperature-dependent', temperatureK: 300.000000001 };
    const result = await deriveIsotropicElasticity(raw, hash); assert(result.values.youngModulus.status === 'unknown' && result.values.youngModulus.reasons[0] === 'DECLARED_CONTEXT_MISMATCH');
    const invalid = elastic(); (invalid.bulk.context!.thermodynamic as unknown as Record<string, unknown>).temperatureK = 0; await rejects(() => deriveIsotropicElasticity(invalid, hash));
  });
  await test('subject kind identity method version form and averaging differences remain unknown', async () => {
    for (const mutate of [(c: CeramicContext) => { c.subject!.id = 'composition:other'; }, (c: CeramicContext) => { c.subject!.kind = 'specimen'; },
      (c: CeramicContext) => { c.method!.id = 'method:other'; }, (c: CeramicContext) => { c.method!.version = '2'; },
      (c: CeramicContext) => { c.form = 'other-form'; }, (c: CeramicContext) => { c.averaging = 'hill'; }]) {
      const raw = elastic(); mutate(raw.shear.context!); const result = await deriveIsotropicElasticity(raw, hash);
      assert(result.values.youngModulus.status === 'unknown' && result.values.poissonRatio.status === 'unknown' && result.values.specificStiffness.status === 'unknown');
    }
  });
  await test('incompatible density cannot erase valid elastic results or qualify specific stiffness', async () => {
    const raw = elastic(); raw.density.context!.method!.id = 'method:unrelated-density'; const result = await deriveIsotropicElasticity(raw, hash);
    assert(result.values.youngModulus.status === 'known' && result.values.poissonRatio.status === 'known' && result.values.specificStiffness.status === 'unknown');
  });
  await test('own equilibrium density with explicit inapplicable averaging composes with matched Hill moduli', async () => {
    const { raw, source } = await elasticWithDerivedDensity(hash), before = canonical(raw), result = await deriveIsotropicElasticity(raw, hash);
    close(source.values.density.value, '5000'); close(result.values.youngModulus.value, '150000000000'); close(result.values.specificStiffness.value, '30000000');
    assert(result.values.specificStiffness.status === 'known' && result.values.specificStiffness.context!.averaging === 'hill');
    assert(raw.density.context!.averaging === 'not-applicable' && (result.input.density as TermFixture).context!.averaging === 'not-applicable' && canonical(raw) === before);
    assert(result.quantitySHA256s.density === await hash(canonical(raw.density)) && result.effectiveContextSHA256s.density === await hash(canonical(raw.density.context)));
  });
  await test('density averaging neutrality cannot hide missing averaging or other assessment mismatches', async () => {
    for (const mutate of [(c: CeramicContext) => { c.averaging = null; }, (c: CeramicContext) => { c.averaging = 'voigt'; },
      (c: CeramicContext) => { c.subject!.id = 'composition:other'; }, (c: CeramicContext) => { c.subject!.kind = 'specimen'; },
      (c: CeramicContext) => { c.method!.id = 'method:other'; }, (c: CeramicContext) => { c.method!.version = '2'; },
      (c: CeramicContext) => { c.thermodynamic = { kind: 'temperature-dependent', temperatureK: 300 }; }, (c: CeramicContext) => { c.form = 'other-form'; }]) {
      const { raw } = await elasticWithDerivedDensity(hash); mutate(raw.density.context!); const result = await deriveIsotropicElasticity(raw, hash);
      assert(result.values.youngModulus.status === 'known' && result.values.specificStiffness.status === 'unknown');
    }
    const missing = (await elasticWithDerivedDensity(hash)).raw; delete (missing.density.context as unknown as Record<string, unknown>).averaging;
    assert((await deriveIsotropicElasticity(missing, hash)).values.specificStiffness.status === 'unknown');
    const unrecognized = (await elasticWithDerivedDensity(hash)).raw; (unrecognized.density.context as unknown as Record<string, unknown>).averaging = 'unknown';
    await rejects(() => deriveIsotropicElasticity(unrecognized, hash), 'UNSUPPORTED_CAPABILITY');
    const exactTemperature = (await elasticWithDerivedDensity(hash)).raw;
    for (const input of [exactTemperature.bulk, exactTemperature.shear]) input.context!.thermodynamic = { kind: 'temperature-dependent', temperatureK: 300 };
    exactTemperature.density.context!.thermodynamic = { kind: 'temperature-dependent', temperatureK: 301 };
    assert((await deriveIsotropicElasticity(exactTemperature, hash)).values.specificStiffness.status === 'unknown');
    const differentModuli = (await elasticWithDerivedDensity(hash)).raw; differentModuli.shear.context!.averaging = 'voigt';
    assert((await deriveIsotropicElasticity(differentModuli, hash)).values.youngModulus.status === 'unknown');
  });
  await test('missing and explicitly unknown terms preserve partial outcomes without zero defaults', async () => {
    assert((await deriveIsotropicElasticity({ schemaVersion: 1 }, hash)).values.youngModulus.status === 'unknown');
    const raw = elastic(); raw.shear.status = 'unknown'; raw.shear.value = null; raw.shear.reasons = ['Synthetic missing term'];
    assert((await deriveIsotropicElasticity(raw, hash)).values.youngModulus.value === null);
    const noDensity = elastic(); noDensity.density.status = 'unknown'; noDensity.density.value = null; noDensity.density.reasons = ['Synthetic missing density'];
    const partial = await deriveIsotropicElasticity(noDensity, hash); assert(partial.values.youngModulus.status === 'known' && partial.values.specificStiffness.value === null);
    assert((await deriveEquilibriumDensity({ schemaVersion: 1 }, hash)).values.density.value === null);
  });
  await test('missing partial and unresolved contexts stay unknown', async () => {
    for (const value of [null, {}, { form: 'declared-synthetic-bulk' }, { ...context(), method: null }, { ...context(), form: ' Unknown ' }]) {
      const raw = elastic(); (raw.bulk as unknown as Record<string, unknown>).context = value;
      assert((await deriveIsotropicElasticity(raw, hash)).values.youngModulus.status === 'unknown');
    }
  });
  await test('Voigt Reuss and Hill labels remain distinct isotropic surrogates without conversion', async () => {
    for (const averaging of ['voigt', 'reuss', 'hill'] as const) {
      const raw = elastic(); for (const input of [raw.bulk, raw.shear, raw.density]) input.context!.averaging = averaging;
      const result = await deriveIsotropicElasticity(raw, hash); assert(result.values.youngModulus.status === 'known' && result.values.youngModulus.context!.averaging === averaging);
      assert(result.evidence === 'derived-from-declared-inputs-unverified' && result.experimentalUncertainty === null);
    }
    const noAverage = elastic(); noAverage.bulk.context!.averaging = noAverage.shear.context!.averaging = 'not-applicable';
    assert((await deriveIsotropicElasticity(noAverage, hash)).values.youngModulus.reasons[0] === 'ELASTIC_AVERAGING_REQUIRED');
  });
  await test('density requires an explicit equilibrium per atom volume not unrelaxed geometry', async () => {
    for (const volumeState of ['hypothetical-unrelaxed', 'unknown']) {
      const raw = density(); raw.equilibriumVolume.volumeState = volumeState; const result = await deriveEquilibriumDensity(raw, hash);
      assert(result.values.density.status === 'unknown' && result.values.density.reasons[0] === 'EXPLICIT_EQUILIBRIUM_VOLUME_REQUIRED');
    }
    const raw = density(); delete (raw.equilibriumVolume as unknown as Record<string, unknown>).volumeState;
    assert((await deriveEquilibriumDensity(raw, hash)).values.density.status === 'unknown');
  });
  await test('density context mismatch or missing mass remains unknown', async () => {
    const raw = density(); raw.massPerAtom.context!.subject!.id = 'composition:other'; assert((await deriveEquilibriumDensity(raw, hash)).values.density.status === 'unknown');
    assert((await deriveEquilibriumDensity({ schemaVersion: 1, equilibriumVolume: density().equilibriumVolume }, hash)).values.density.status === 'unknown');
  });
  await test('total cell volumes and caller atom counts cannot be promoted to equilibrium volume', async () => {
    const raw = density(); raw.equilibriumVolume.unit = 'angstrom^3'; await rejects(() => deriveEquilibriumDensity(raw, hash));
    await rejects(() => deriveEquilibriumDensity({ ...density(), cellAtomCount: 2 }, hash));
    await rejects(() => deriveIsotropicElasticity({ ...elastic(), massPerAtom: density().massPerAtom }, hash));
  });
  await test('units schema extensions and undeclared thermodynamic aliases reject', async () => {
    for (const unit of ['GPa', 'MPa', 'Pa*m3/kg']) { const raw = elastic(); raw.bulk.unit = unit; await rejects(() => deriveIsotropicElasticity(raw, hash)); }
    await rejects(() => deriveIsotropicElasticity({ ...elastic(), schemaVersion: 2 }, hash));
    await rejects(() => deriveIsotropicElasticity({ ...elastic(), porosity: 0.1 }, hash));
    const raw = elastic(); (raw.shear.context!.thermodynamic as unknown as Record<string, unknown>).kind = 'static-0K'; await rejects(() => deriveIsotropicElasticity(raw, hash));
  });
  await test('nonpositive nonfinite and operational numeric bounds reject rather than clip', async () => {
    for (const value of [0, -1, NaN, Infinity, 1e201, 1e-101]) { const raw = elastic(); raw.bulk.value = value; await rejects(() => deriveIsotropicElasticity(raw, hash)); }
    for (const value of [0, -1, 1e151, 1e-101]) { const raw = elastic(); raw.density.value = value; await rejects(() => deriveIsotropicElasticity(raw, hash)); }
    for (const value of [0, 1e-41, 1e-19]) { const raw = density(); raw.massPerAtom.value = value; await rejects(() => deriveEquilibriumDensity(raw, hash)); }
    for (const value of [0, 1e-13, 1e13]) { const raw = density(); raw.equilibriumVolume.value = value; await rejects(() => deriveEquilibriumDensity(raw, hash)); }
  });
  await test('unknown status requires explicit null and reasons and cannot become a known favorable value', async () => {
    const raw = elastic(); raw.bulk.status = 'unknown'; await rejects(() => deriveIsotropicElasticity(raw, hash));
    raw.bulk.value = null; raw.bulk.reasons = []; await rejects(() => deriveIsotropicElasticity(raw, hash));
    const known = elastic(); known.bulk.reasons = ['Attempt to conflate states']; await rejects(() => deriveIsotropicElasticity(known, hash));
  });
  await test('unrelated input bounds remain exact inputs and do not create experimental uncertainty', async () => {
    const raw = elastic(); raw.bulk.uncertainty = { kind: 'declared-bounds', lower: 90e9, upper: 110e9, unit: 'Pa' };
    raw.shear.uncertainty = { kind: 'declared-bounds', lower: 50e9, upper: 70e9, unit: 'Pa' };
    const result = await deriveIsotropicElasticity(raw, hash); assert(result.values.youngModulus.status === 'known' && result.experimentalUncertainty === null && result.numericalErrorBound === null);
    assert(canonical(result.input.bulk) === canonical(raw.bulk));
    raw.bulk.uncertainty = { kind: 'declared-bounds', lower: 110e9, upper: 90e9, unit: 'Pa' }; await rejects(() => deriveIsotropicElasticity(raw, hash));
  });
  await test('unsafe JSON accessors cycles classes and oversized data reject before executing getters', async () => {
    let called = 0; const accessor = { schemaVersion: 1, get bulk() { called++; return elastic().bulk; } };
    await rejects(() => deriveIsotropicElasticity(accessor, hash)); assert(called === 0);
    const cycle: Record<string, unknown> = { schemaVersion: 1 }; cycle.bulk = cycle; await rejects(() => deriveIsotropicElasticity(cycle, hash));
    await rejects(() => deriveIsotropicElasticity(new Date(), hash));
    const huge = elastic(); huge.bulk.provenance.sourceVersion = 'x'.repeat(ceramicLimits.inputBytes); await rejects(() => deriveIsotropicElasticity(huge, hash));
  });
  await test('exact source provenance input context and output hashes bind actual preimages', async () => {
    const raw = elastic(), result = await deriveIsotropicElasticity(raw, hash);
    assert(result.inputSHA256 === await hash(canonical(raw)) && result.quantitySHA256s.bulk === await hash(canonical(raw.bulk)) && result.effectiveContextSHA256s.bulk === await hash(canonical(raw.bulk.context)));
    const { outputSHA256, ...content } = result; assert(outputSHA256 === await hash(canonical(content)));
    raw.bulk.provenance.sourceSHA256 = 'b'.repeat(64); const other = await deriveIsotropicElasticity(raw, hash);
    assert(other.inputSHA256 !== result.inputSHA256 && other.outputSHA256 !== result.outputSHA256 && other.values.youngModulus.value === result.values.youngModulus.value);
  });
  await test('canonical field order is stable without normalizing substantive context differences', async () => {
    const raw = elastic(), reordered = { density: raw.density, shear: raw.shear, bulk: raw.bulk, schemaVersion: 1 };
    const a = await deriveIsotropicElasticity(raw, hash), b = await deriveIsotropicElasticity(reordered, hash); assert(a.outputSHA256 === b.outputSHA256);
  });
  await test('captured inputs survive asynchronous hashing mutation and output snapshots are frozen', async () => {
    const raw = elastic(), expected = await deriveIsotropicElasticity(clone(raw), hash);
    const result = await deriveIsotropicElasticity(raw, async text => { raw.bulk.value = 1; return hash(text); });
    assert((result.input.bulk as TermFixture).value === 100e9 && result.values.youngModulus.value === expected.values.youngModulus.value && result.outputSHA256 === expected.outputSHA256 && Object.isFrozen(result.input) && Object.isFrozen(result.values.youngModulus));
  });
  await test('invalid native hash responses and duplicate quantity identities reject', async () => {
    await rejects(() => deriveIsotropicElasticity(elastic(), async () => 'unverified'));
    const raw = elastic(); raw.shear.id = raw.bulk.id; await rejects(() => deriveIsotropicElasticity(raw, hash));
  });
  await test('Poisson endpoint loss of precision fails closed without a physical clamp', async () => {
    const raw = elastic(); raw.bulk.value = 1e200; raw.shear.value = 1e-100; await rejects(() => deriveIsotropicElasticity(raw, hash), 'NUMERIC_RANGE');
  });
}
