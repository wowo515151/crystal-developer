import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { inspectSchinkeKnot } from '../apps/web/owned-workbench/schinke-query.mjs';

const bytes = await readFile(new URL('../solar-reference/schinke-2015-silicon-alpha-table-i.json', import.meta.url));
const assumption = 'treat-source-nm-as-vacuum';

test('exact source knots retain source uncertainty and explicit conditional units', async () => {
  for (const [nm, alpha, perMetre, uncertainty] of [
    ['250', '1.804e+6', 1.804e8, '0.26'],
    ['1200', '1.456e-2', 1.456, '11'],
    ['1450', '9.447e-9', 9.447e-7, '180'],
  ]) {
    const result = await inspectSchinkeKnot(bytes, nm, assumption);
    assert.equal(result.sample.status, 'known');
    assert.equal(result.sourceSample.wavelengthNm, nm);
    assert.equal(result.sourceSample.alphaCmInverse, alpha);
    assert.equal(result.sourceSample.relativeExpandedUncertaintyPercent, uncertainty);
    assert.equal(result.sample.unit, '1/m');
    assert.ok(Math.abs(result.sample.value - perMetre) <= Math.abs(perMetre) * 1e-14);
    assert.equal(result.source.doi, '10.1063/1.4923379');
    assert.equal(result.wavelengthAssumption, assumption);
    assert.equal(result.sourceWavelengthMedium, null);
    for (const key of ['physicalSpecimenIdentity', 'thicknessM', 'doping', 'fundamentalGapEV', 'directAllowedGapEV', 'uncertaintyCovariance'])
      assert.equal(result[key], null);
    assert.equal(result.scientificAdmission, false);
    assert.equal(result.slmeValidated, false);
    assert.equal(result.cellValidated, false);
  }
});

test('unobserved and outside wavelengths abstain without a source value', async () => {
  for (const [nm, reason] of [['249', 'OUTSIDE_COVERAGE'], ['255', 'INTERPOLATION_UNAVAILABLE'], ['1451', 'OUTSIDE_COVERAGE']]) {
    const result = await inspectSchinkeKnot(bytes, nm, assumption);
    assert.deepEqual(result.sample, { status: 'unknown', reason });
    assert.equal(result.sourceSample, null);
  }
});

test('missing interpretation, invalid input and altered source cannot produce a knot', async () => {
  await assert.rejects(() => inspectSchinkeKnot(bytes, '250'), { code: 'UNSUPPORTED_CAPABILITY' });
  for (const nm of ['', 'NaN', '-1', '250e0', '250.000000001'])
    await assert.rejects(() => inspectSchinkeKnot(bytes, nm, assumption), { code: 'VALIDATION_FAILED' });
  const altered = new Uint8Array(bytes);
  altered[altered.length - 1] ^= 1;
  await assert.rejects(() => inspectSchinkeKnot(altered, '250', assumption), { code: 'VALIDATION_FAILED' });
});
