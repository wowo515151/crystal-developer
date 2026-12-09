import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { calculateFirstPartySphereUnionArea } from '../dataviewer/solvers/adapters/first-party-sphere-union-area-core.mjs';
import { validateFirstPartySphereUnionAreaInput } from '../dataviewer/solvers/adapters/first-party-sphere-union-area-contract.mjs';

const fixtureBytes = readFileSync(new URL('./fixtures/first-party-sphere-union-area-reference.json', import.meta.url));
const reference = JSON.parse(fixtureBytes.toString('utf8'));

function metric(result, label) {
  const row = result.metrics.find(item => item.label === label);
  assert.ok(row, `missing metric ${label}`);
  return row.value;
}

function expectedPiArea(multiple) {
  return multiple * Math.PI;
}

test('hand-derived geometry fixture is pinned', () => {
  assert.equal(fixtureBytes.length, 3415);
  assert.equal(createHash('sha256').update(fixtureBytes).digest('hex'), '42dbe097002714db3ed67515af035df83f2d9b0e2e4802aaeed690710e3a5df2');
  assert.equal(reference.schema, 'crystaldeveloper.first-party-sphere-union-area-reference.v2');
  assert.equal(reference.cases.length, 7);
});

for (const fixture of reference.cases.slice(0, 3)) {
  test(`matches exact sphere geometry: ${fixture.id}`, () => {
    const result = calculateFirstPartySphereUnionArea(fixture.input);
    const expected = fixture.expected;
    assert.equal(result.kind, 'sphere-union-area-core-data');
    assert.equal(Object.hasOwn(result, 'network'), false);
    assert.equal(metric(result, 'Total estimated exposed area'), expectedPiArea(expected.totalAreaPiMultiple));
    for (let site = 0; site < fixture.input.siteLabels.length; site++) {
      assert.equal(result.geometryData.siteLabels[site], fixture.input.siteLabels[site]);
      assert.equal(metric(result, `Site ${fixture.input.siteLabels[site]} estimated exposed area`), expectedPiArea(expected.perSiteAreaPiMultiples[site]));
      assert.equal(metric(result, `Site ${fixture.input.siteLabels[site]} exposed samples`), expected.exactExposedSampleCounts[site]);
    }
  });
}

for (const fixture of reference.cases.slice(3, 5)) {
  test(`4096-sample overlap estimate matches its independent cap formula: ${fixture.id}`, () => {
    const result = calculateFirstPartySphereUnionArea(fixture.input);
    const expected = fixture.expected;
    const total = metric(result, 'Total estimated exposed area');
    const exactTotal = expectedPiArea(expected.totalAreaPiMultiple);
    assert.ok(Math.abs(total - exactTotal) / exactTotal <= expected.relativeAreaErrorBound);
    for (let site = 0; site < fixture.input.siteLabels.length; site++) {
      const label = fixture.input.siteLabels[site];
      const area = metric(result, `Site ${label} estimated exposed area`);
      const exact = expectedPiArea(expected.perSiteAreaPiMultiples[site]);
      assert.ok(Math.abs(area - exact) / exact <= expected.relativeAreaErrorBound);
    }
    assert.deepEqual(result.geometryData.siteLabels, fixture.input.siteLabels);
    assert.deepEqual(result.geometryData.centersAngstrom, fixture.input.coordinatesAngstrom);
    assert.match(result.provenance.sampling, /orientation/u);
  });
}

test('near-concentric containment is invariant under the declared common translation', () => {
  const origin = calculateFirstPartySphereUnionArea(reference.cases[5].input);
  const translated = calculateFirstPartySphereUnionArea(reference.cases[6].input);
  assert.deepEqual(translated.geometryData.exposedSampleCounts, origin.geometryData.exposedSampleCounts);
  assert.deepEqual(translated.geometryData.estimatedAreasAngstrom2, origin.geometryData.estimatedAreasAngstrom2);
  assert.deepEqual(origin.geometryData.exposedSampleCounts, [0, 1024]);
  assert.equal(origin.geometryData.estimatedAreasAngstrom2[0], 0);
  const outerRadius = reference.cases[5].input.sphereRadiiAngstrom[1] + reference.cases[5].input.probeRadiusAngstrom;
  assert.equal(origin.geometryData.estimatedAreasAngstrom2[1], 4 * Math.PI * outerRadius * outerRadius);
});

test('default probe and sampling settings are explicit and synthetic', () => {
  const input = { name: 'defaults', coordinatesAngstrom: [[0,0,0]], siteLabels: ['A'], sphereRadiiAngstrom: [1] };
  const validated = validateFirstPartySphereUnionAreaInput(input);
  assert.equal(validated.probeRadiusAngstrom, 0.25);
  assert.equal(validated.samplesPerSphere, 1024);
  assert.equal(validated.expandedRadiiAngstrom[0], 1.25);
  const result = calculateFirstPartySphereUnionArea(input);
  assert.match(result.provenance.radii, /not a water or physical-solvent parameter/u);
  assert.equal(metric(result, 'Total estimated exposed area'), 4 * Math.PI * 1.25 ** 2);
});

test('site permutation preserves labeled per-site estimates', () => {
  const input = reference.cases[3].input;
  const original = calculateFirstPartySphereUnionArea(input);
  const order = [1, 0];
  const permuted = calculateFirstPartySphereUnionArea({
    ...input,
    coordinatesAngstrom: order.map(index => input.coordinatesAngstrom[index]),
    sphereRadiiAngstrom: order.map(index => input.sphereRadiiAngstrom[index]),
    siteLabels: order.map(index => input.siteLabels[index]),
  });
  for (const label of input.siteLabels) {
    assert.equal(metric(permuted, `Site ${label} exposed samples`), metric(original, `Site ${label} exposed samples`));
    assert.equal(metric(permuted, `Site ${label} estimated exposed area`), metric(original, `Site ${label} estimated exposed area`));
  }
  assert.equal(metric(permuted, 'Total estimated exposed area'), metric(original, 'Total estimated exposed area'));
});

test('validator rejects invalid bounds, duplicate expanded spheres, and getters without invoking them', () => {
  const base = reference.cases[0].input;
  assert.throws(() => validateFirstPartySphereUnionAreaInput({ ...base, extra: true }), TypeError);
  assert.throws(() => validateFirstPartySphereUnionAreaInput({ ...base, sphereRadiiAngstrom: [0] }), RangeError);
  assert.throws(() => validateFirstPartySphereUnionAreaInput({ ...base, sphereRadiiAngstrom: [50.01] }), RangeError);
  assert.throws(() => validateFirstPartySphereUnionAreaInput({ ...base, probeRadiusAngstrom: 5.01 }), RangeError);
  assert.throws(() => validateFirstPartySphereUnionAreaInput({ ...base, samplesPerSphere: 512 }), RangeError);
  assert.throws(() => validateFirstPartySphereUnionAreaInput({ ...base, coordinatesAngstrom: [[1000.01,0,0]] }), RangeError);
  assert.throws(() => validateFirstPartySphereUnionAreaInput({
    name: 'duplicate', coordinatesAngstrom: [[0,0,0],[0,0,0]], siteLabels: ['A','B'], sphereRadiiAngstrom: [1,1], probeRadiusAngstrom: 0,
  }), RangeError);

  let getterCalls = 0;
  const getterInput = { ...base };
  Object.defineProperty(getterInput, 'coordinatesAngstrom', { enumerable: true, get() { getterCalls++; return base.coordinatesAngstrom; } });
  assert.throws(() => validateFirstPartySphereUnionAreaInput(getterInput), TypeError);
  assert.equal(getterCalls, 0);
  const toJSONInput = { ...base, toJSON() { getterCalls++; return {}; } };
  assert.throws(() => validateFirstPartySphereUnionAreaInput(toJSONInput), TypeError);
  assert.equal(getterCalls, 0);
});

test('maximum validated input remains inside fixed comparison and metric bounds', () => {
  const count = 24;
  const input = {
    name: 'bounded maximum',
    coordinatesAngstrom: Array.from({ length: count }, (_, index) => [index * 3, 0, 0]),
    siteLabels: Array.from({ length: count }, (_, index) => `S${index + 1}`),
    sphereRadiiAngstrom: Array.from({ length: count }, () => 1),
    probeRadiusAngstrom: 5,
    samplesPerSphere: 4096,
  };
  const validated = validateFirstPartySphereUnionAreaInput(input);
  assert.equal(validated.neighborChecks, 2_260_992);
  assert.equal(4 + 2 * count, 52);
});
