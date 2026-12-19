import assert from 'node:assert/strict';
import { test } from 'node:test';
import { assessThermalSubstrate } from '../packages/applications/src/thermal-substrate.ts';
import { validateOwnedProvenance } from '../packages/projects/src/owned-project-contracts.ts';

const validators = { validateProvenance: validateOwnedProvenance };
const clone = value => structuredClone(value);
function fixture() {
  const subject = { kind: 'specimen', id: 'fixture:substrate' };
  const common = { temperature: { value: 300, unit: 'K' }, direction: 'z', tensorConvention: 'Cartesian specimen axes', form: 'dense plate' };
  const thermalConditions = { ...clone(common), contribution: 'total', measurementMethod: 'synthetic:thermal' };
  const electricalConditions = { ...clone(common), doping: 'declared-undoped', carrierType: 'declared-insulating',
    carrierConcentration: { value: 0, unit: '1/m3' }, measurementMethod: 'synthetic:electrical', electricalBoundary: 'declared DC field' };
  function record(id, propertyId, unit, value, conditions) {
    return { id, subject: clone(subject), propertyId, unit, conditions: clone(conditions), method: { id: 'fixture:method', version: '1' },
      value: { kind: 'scalar', value: { status: 'known', value } }, uncertainty: { kind: 'unknown', reasons: ['Synthetic uncertainty unavailable'] },
      provenance: { origin: 'synthetic_fixture', extraction: 'direct_record', review: 'validated_schema', phaseMatch: 'exact', sources: [],
        methodId: 'fixture:method', methodVersion: '1', inputIds: [], limitations: ['Synthetic declared input only'] },
      applicability: { requiredConditions: [], limitations: ['Synthetic fixture'] } };
  }
  return { schemaVersion: 1, subject, conditions: common,
    thermal: { conditions: thermalConditions, minimum: { value: 15, unit: 'W/(m*K)' }, evidence: record('fixture:k', 'thermal_conductivity', 'W/(m*K)', 20, thermalConditions) },
    insulation: { conditions: electricalConditions, maximum: { value: 2e-8, unit: 'S/m' }, evidence: record('fixture:sigma', 'electrical_conductivity', 'S/cm', 1e-10, electricalConditions) },
    uncertaintyPolicy: 'nominal', additionalRequiredGates: [], geometry: { subject: clone(subject), form: 'dense plate', direction: 'z',
      thickness: { value: 2, unit: 'cm' }, area: { value: 200, unit: 'cm2' } } };
}
const assess = input => assessThermalSubstrate(input, validators);
test('declared directional scalar limits and dimensional one-dimensional resistance', () => {
  const input = fixture(), before = JSON.stringify(input), result = assess(input);
  assert.equal(result.status, 'pass');
  assert.equal(result.thermal.nominal.value, 20);
  assert.ok(Math.abs(result.insulation.nominal.value - 1e-8) < 1e-20);
  // 0.02 m / (20 W/(m K) * 0.02 m²) = 0.05 K/W.
  assert.ok(Math.abs(result.resistance.value - 0.05) < 1e-14);
  assert.equal(result.resistance.unit, 'K/W');
  assert.equal(JSON.stringify(input), before);
  assert.ok(Object.isFrozen(result.input.thermal.evidence));
  assert.ok(Object.values(result.qualifications).every(value => value === false));
});
test('missing insulation and unsupported required gates leave independent thermal resistance available', () => {
  const input = fixture(); input.insulation.evidence = null; input.additionalRequiredGates = ['breakdown', 'loss', 'strength', 'expansion', 'durability'];
  const result = assess(input);
  assert.equal(result.status, 'unknown'); assert.equal(result.insulation.status, 'unknown');
  assert.ok(result.additional.every(gate => gate.status === 'unknown'));
  assert.ok(Math.abs(result.resistance.value - 0.05) < 1e-14);
});
test('wrong specimen, form, direction, temperature, contribution and unrelated property cannot transfer', () => {
  for (const change of [r => { r.subject.id = 'fixture:other'; }, r => { r.conditions.form = 'powder'; },
    r => { r.conditions.direction = 'x'; }, r => { r.conditions.temperature.value = 301; },
    r => { r.conditions.contribution = 'lattice'; }, r => { r.propertyId = 'elastic_modulus'; r.unit = 'Pa'; }]) {
    const input = fixture(); change(input.thermal.evidence);
    const result = assess(input); assert.equal(result.thermal.status, 'unknown'); assert.equal(result.resistance.status, 'unknown');
  }
  const input = fixture(); input.thermal.conditions.contribution = 'lattice';
  assert.equal(assess(input).thermal.status, 'unknown');
  input.geometry.direction = 'x'; assert.equal(assess(input).resistance.status, 'unknown');
});
test('explicit uncertainty bounds convert their own units and can fail or straddle a limit', () => {
  const input = fixture(); input.uncertaintyPolicy = 'require-bounds';
  assert.equal(assess(input).thermal.status, 'unknown'); assert.equal(assess(input).resistance.status, 'known');
  input.thermal.evidence.uncertainty = { kind: 'reported', minus: 1, plus: 1, unit: 'W/(m*K)', description: 'Synthetic bounds', sourceIds: ['fixture:source'] };
  input.thermal.evidence.provenance.sources = [{ id: 'fixture:source', url: 'https://example.invalid/fixture', originalRecord: 'Synthetic', snapshotVersion: '1', snapshotHash: '0'.repeat(64), license: 'CC0-1.0', retrievedAt: '2026-11-30T12:00:00Z' }];
  input.insulation.evidence.uncertainty = { kind: 'reported', minus: 0.5e-8, plus: 1.5e-8, unit: 'S/m', description: 'Synthetic bounds', sourceIds: ['fixture:source'] };
  input.insulation.evidence.provenance.sources = clone(input.thermal.evidence.provenance.sources);
  const result = assess(input); assert.equal(result.thermal.status, 'pass'); assert.equal(result.insulation.status, 'unknown');
  assert.ok(Math.abs(result.insulation.bounds[0] - 0.5e-8) < 1e-20); assert.ok(Math.abs(result.insulation.bounds[1] - 2.5e-8) < 1e-20);
  input.uncertaintyPolicy = 'nominal'; input.thermal.minimum.value = 25;
  assert.equal(assess(input).status, 'fail'); assert.equal(assess(input).resistance.status, 'known');
});
test('malformed, incompatible, nonfinite and unsupported reductions fail closed', () => {
  for (const change of [r => { r.thermal.minimum.unit = 'Pa'; }, r => { r.geometry.area.value = 0; },
    r => { r.geometry.thickness.value = Infinity; }, r => { r.insulation.maximum.value = NaN; },
    r => { r.additionalRequiredGates = ['strength', 'strength']; }, r => { r.extra = true; },
    r => { r.subject.kind = 'phase'; }]) {
    const input = fixture(); change(input); assert.throws(() => assess(input));
  }
  const input = fixture(); input.thermal.evidence.value = { kind: 'curve', axis: { id: 'temperature', unit: 'K' }, interpolation: 'linear', samples: [
    { x: 290, y: { status: 'known', value: 19 } }, { x: 310, y: { status: 'known', value: 21 } }] };
  assert.equal(assess(input).thermal.status, 'unknown'); assert.equal(assess(input).resistance.status, 'unknown');
});
