import assert from 'node:assert/strict';
import test from 'node:test';
import { ceramicCase } from '../apps/web/owned-workbench/hosted-structural-ceramic-cases.mjs';
import { reviewCeramicLots } from '../packages/sdk/src/ceramic-lot-review-native.mjs';
import { dispatchCeramicLotAgent } from '../packages/sdk/src/ceramic-lot-review-agent.mjs';

// Every record is invented. Even the declared experimental labels below
// exercise caller assertions only, never the findings of a real source.
function candidate(selectionId = 'sample-1') {
  const fixture = ceramicCase();
  const identity = { materialId: 'simulated:oxide', compositionId: 'composition:1', phaseId: 'phase:1',
    specimenId: fixture.subject.id, lotId: 'lot:1', grade: 'grade-A', routeId: 'press-and-fire:1',
    shape: 'bar', orientation: 'through-thickness', texture: 'measured-texture:1' };
  const methods = {}, measurements = {};
  const conditions = { ...fixture.context, pressure: { value: 100000, unit: 'Pa' } };
  for (const key of ['strength','porosity','modulus','density']) {
    const record = structuredClone(fixture[key].evidence);
    methods[key] = record.conditions.measurementMethod;
    record.provenance.origin = 'experimental';
    record.provenance.sources[0].snapshotHash = '1'.repeat(64);
    measurements[key] = { binding: { ...identity }, record, densityBasis: key === 'density' ? 'measured-bulk-specimen' : null,
      relationship: 'held-out', temperatureBasis: 'measured' };
  }
  const selection = { identity, conditions, methods, totalPorosityFraction: 0.02, calibrationSHA256: ['f'.repeat(64)] };
  return { selectionId, selection, measurements };
}
const request = (...candidates) => ({ schemaVersion: 1, candidates });
const inspect = row => reviewCeramicLots(request(row)).rows[0];
const agent = async (raw, signal) => JSON.parse(await dispatchCeramicLotAgent(JSON.stringify({
  protocolVersion: 1, method: 'materials.ceramicLots.review', requestId: 'ceramic:demo', arguments: [raw]
}), signal));
const issues = (r, key) => r.metrics.find(m => m.key === key).issues;

test('preserves row order and context without calculating or qualifying', async () => {
  const complete = candidate('first'), incomplete = candidate('second'), grade = candidate('third');
  incomplete.measurements.strength = null;
  grade.measurements.density.binding.grade = 'substitute-grade';
  const payload = request(complete, incomplete, grade);
  const before = structuredClone(payload);
  const value = reviewCeramicLots(payload);
  assert.deepEqual(value.rows.map(r => r.selectionId), ['first','second','third']);
  assert.deepEqual(value.rows.map(r => r.status), ['ready-for-human-review','withheld','withheld']);
  assert.equal(value.ready, 1);
  assert.deepEqual(value.rows[0].selection, complete.selection);
  assert.deepEqual(issues(value.rows[1], 'strength'), ['MISSING_FLEXURAL_STRENGTH']);
  assert.deepEqual(issues(value.rows[2], 'density'), ['binding.grade']);
  assert.equal(value.qualification, false);
  assert.equal(value.strengthInferred, false);
  assert.equal(value.equilibriumDensityInferred, false);
  assert.equal(value.admittedModels, 0);
  assert.equal(value.rows[0].specificStiffness, undefined);
  assert.deepEqual(payload, before); assert(!Object.isFrozen(complete)); assert(Object.isFrozen(value.rows[0].selection.identity));
  assert.deepEqual((await agent(payload)).value, value);
});

test('one altered source declaring any different product boundary blocks the join', () => {
  for (const key of Object.keys(candidate().selection.identity)) {
    const row = candidate(); row.measurements.modulus.binding[key] = 'different';
    const result = inspect(row);
    assert.equal(result.status, 'withheld', key);
    assert(issues(result, 'modulus').includes('binding.' + key), key);
    assert.deepEqual(issues(result, 'porosity'), []);
  }
  const unknown = candidate(); unknown.selection.identity.texture = 'unknown';
  assert(inspect(unknown).reasons.includes('selection.texture'));
});
test('temperature and pressure are measurements, never firing conditions', () => {
  const row = candidate(); row.measurements.modulus.record.conditions.temperature = { value: 1473.15, unit: 'K' };
  assert(issues(inspect(row), 'modulus').includes('conditions.temperature'));
  row.measurements.modulus.record.conditions.temperature = { value: 300, unit: 'K' };
  row.measurements.modulus.temperatureBasis = 'assumed';
  assert(issues(inspect(row), 'modulus').includes('MEASUREMENT_TEMPERATURE_UNRESOLVED'));
  const bad = candidate(); delete bad.measurements.strength.record.conditions.pressure;
  assert(issues(inspect(bad), 'strength').includes('conditions.pressure'));
});
test('keeps source-linked methods and specimen axes distinct', () => {
  const row = candidate(); row.measurements.modulus.record.conditions.direction = 'x';
  row.measurements.strength.record.conditions.measurementMethod = 'compression';
  row.measurements.porosity.record.method.version = 'changed';
  row.measurements.density.record.subject.id = 'specimen:other';
  const reviewed = inspect(row);
  assert(issues(reviewed, 'modulus').includes('conditions.direction'));
  assert(issues(reviewed, 'strength').includes('TEST_METHOD_MISMATCH'));
  assert(issues(reviewed, 'porosity').includes('INVALID_PROPERTY_RECORD'));
  assert(issues(reviewed, 'density').includes('subject'));
});
test('never substitutes stiffness, open porosity or cell density for a specimen record', () => {
  for (const densityBasis of ['unrelaxed-cell','equilibrium-crystal','theoretical','skeletal','unknown']) {
    const row = candidate(); row.measurements.density.densityBasis = densityBasis;
    assert(issues(inspect(row), 'density').includes('DENSITY_BASIS_UNSUPPORTED'));
  }
  const row = candidate();
  row.measurements.strength = structuredClone(row.measurements.modulus);
  row.measurements.porosity.record.value.value.value = 0.379;
  row.selection.totalPorosityFraction = 0.388;
  const answer = inspect(row);
  assert(issues(answer, 'strength').includes('NO_PROPERTY_SUBSTITUTION'));
  assert(answer.reasons.includes('DUPLICATE_PROPERTY_RECORD'));
  assert(issues(answer, 'porosity').includes('TOTAL_FRACTION_DISAGREES'));
  row.selection.totalPorosityFraction = 38.8;
  assert(inspect(row).reasons.includes('selection.totalPorosityFraction'));
});
test('withholds reused sources, same-study rows, assumptions and invented scientific provenance', () => {
  const row = candidate(); row.measurements.density.record.provenance.sources[0].snapshotHash = 'f'.repeat(64);
  row.measurements.strength.relationship = 'same-study';
  row.measurements.modulus.record.provenance.origin = 'synthetic_fixture';
  row.measurements.porosity.record.uncertainty = { kind: 'unknown', reasons: ['absent'] };
  const result = inspect(row);
  assert(issues(result, 'density').includes('CALIBRATION_SNAPSHOT_REUSED'));
  assert(issues(result, 'strength').includes('REFERENCE_RELATIONSHIP_NOT_HELD_OUT'));
  assert(issues(result, 'modulus').includes('evidence.origin'));
  assert(issues(result, 'porosity').includes('REPORTED_UNCERTAINTY_REQUIRED'));
});
test('conflicting snapshots cannot borrow an existing source identity', () => {
  const row = candidate();
  row.measurements.modulus.record.provenance.sources[0].snapshotHash = '9'.repeat(64);
  assert(inspect(row).reasons.includes('AMBIGUOUS_SOURCE_SNAPSHOT'));
  row.selection.calibrationSHA256 = [];
  assert(inspect(row).reasons.includes('CALIBRATION_LEDGER_REQUIRED'));
});
test('known retained sources are not upgraded by changing declarations', () => {
  for (const [doi, reason] of [['10.1016/j.jeurceramsoc.2019.01.005','ALUMINA_ROOM_TEMPERATURE_ONLY'],
    ['10.3390/ma14195565','ALN_THERMAL_SAME_STUDY_ONLY'], ['10.6028/jres.109.036','MUNRO_FIT_NOT_SPECIMEN_MEASUREMENT'],
    ['10.1111/jace.16751','ALUMINA_PRESSURE_SERIES_NOT_POINT_REFERENCE']]) {
    const row = candidate();
    row.measurements.modulus.record.provenance.sources[0].doi = doi;
    assert(issues(inspect(row), 'modulus').includes(reason));
  }
});
test('malformed or absent evidence stays local; duplicate candidate IDs reject the envelope', async () => {
  const bad = candidate('bad'), missing = candidate('missing');
  bad.measurements.modulus.record.method = {};
  missing.measurements.strength = null;
  const result = reviewCeramicLots(request(bad, missing, candidate('good')));
  assert.deepEqual(result.rows.map(r => r.status), ['withheld','withheld','ready-for-human-review']);
  assert(issues(result.rows[0], 'modulus').includes('INVALID_PROPERTY_RECORD'));
  assert.throws(() => reviewCeramicLots(request(bad, bad)));
  assert.equal((await agent(request(bad,bad))).ok, false);
});
test('size limits, cancellation and closed wire schema fail without leaking evidence', async () => {
  const signal = AbortSignal.abort();
  assert.throws(() => reviewCeramicLots(request(candidate()), signal), { code: 'CANCELLED' });
  assert.equal((await agent(request(candidate()), signal)).error.code, 'CANCELLED');
  const bad = await dispatchCeramicLotAgent('private invalid payload');
  assert(!bad.includes('private'));
  assert.equal(JSON.parse(await dispatchCeramicLotAgent('a'.repeat(525313))).error.code, 'RESOURCE_LIMIT');
  assert.throws(() => reviewCeramicLots(request(...Array.from({ length: 17 }, (_, n) => candidate('row:' + n)))));
  assert.equal((await agent({ ...request(candidate()), qualification: true })).ok, false);
  const cyclic = candidate(); cyclic.selection.identity.loop = cyclic;
  assert.throws(() => reviewCeramicLots(request(cyclic)));
});
test('source temperature and total fraction cannot be replaced with missing axes or an unreviewed pool', async () => {
  const row = candidate('other-grade');
  row.selection.identity.grade = 'unknown';
  row.selection.conditions.temperature = { value: 20, unit: 'K' };
  const pack = request(row, candidate('same-id-other-selection'));
  const response = await agent(pack);
  assert.deepEqual(response.value.rows.map(r => r.status), ['withheld', 'ready-for-human-review']);
  assert.equal(response.value.rows[0].selection.identity.grade, 'unknown');
  const missing = candidate(); delete missing.measurements.modulus.record.conditions.tensorConvention;
  assert.equal(inspect(missing).status, 'withheld');
  const repeated = candidate();
  repeated.measurements.strength.record.provenance.review = 'unreviewed';
  assert(issues(inspect(repeated), 'strength').includes('evidence.review'));
  const nominal = candidate();
  nominal.selection.conditions.temperature = { value: 20, unit: 'degC' };
  assert.equal(inspect(nominal).status, 'withheld');
});
test('synthetic declarations preserve original references but never admit a retained source', () => {
  const row = candidate(); row.measurements.density.record.provenance.origin = 'synthetic_fixture';
  const out = inspect(row);
  const density = out.metrics.find(r => r.key === 'density');
  assert.equal(density.observation.densityBasis, 'measured-bulk-specimen');
  assert.equal(density.observation.sources[0].snapshotHash, '1'.repeat(64));
  assert.equal(density.observation.binding.routeId, row.selection.identity.routeId);
  assert.equal(density.observation.origin, 'synthetic_fixture');
  assert.equal(out.status, 'withheld');
});
