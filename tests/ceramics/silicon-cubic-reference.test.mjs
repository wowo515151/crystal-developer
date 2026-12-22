import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { deriveCubicDirectionalYoung } from '../../packages/ceramics/src/cubic-directional.ts';
import { evaluateSiliconCubicReference, siliconCubicReferenceSHA256 } from '../../packages/ceramics/src/silicon-cubic-reference.ts';

const hash = async text => createHash('sha256').update(text, 'utf8').digest('hex');
const text = await readFile(new URL('../../packages/ceramics/data/silicon-cubic-zhang-2014.json', import.meta.url), 'utf8');
const fixture = () => ({ schemaVersion: 1, frame: 'conventional-cubic-crystal-axes',
  stiffness: { c11: 165.7e9, c12: 63.9e9, c44: 79.6e9, unit: 'Pa' }, direction: [1,0,0],
  source: { id: 'source:declared', version: '1', sha256: 'a'.repeat(64), temperatureK: null } });

test('published matrix calculations agree at the reported integer GPa precision', async () => {
  assert.equal(await hash(text), siliconCubicReferenceSHA256);
  const result = await evaluateSiliconCubicReference(text, hash);
  assert.deepEqual(result.results.map(x => x.publishedGPa), [130,169,188,152]);
  assert.deepEqual(result.results.map(x => x.direction), [[1,0,0],[1,1,0],[1,1,1],[3,1,1]]);
  for (const row of result.results) {
    assert.ok(Math.abs(row.differenceGPa) <= 0.500000001);
    assert.equal(row.derived.input.source.sha256, siliconCubicReferenceSHA256);
    assert.equal(row.derived.input.source.temperatureK, null);
  }
  assert.equal(result.experimentalValidation, false); assert.equal(result.scientificAdmission, false);
  assert.ok(Object.isFrozen(result.results[0].derived.input));
  await assert.rejects(() => evaluateSiliconCubicReference(text + ' ', hash), { code: 'VALIDATION_FAILED' });
});

test('direction symmetry, isotropic limit and invalid stiffness/frame/identity guards', async () => {
  const a = fixture(), b = fixture(); a.direction = [3,1,1]; b.direction = [-2,6,-2];
  const x = await deriveCubicDirectionalYoung(a, hash), y = await deriveCubicDirectionalYoung(b, hash);
  assert.ok(Math.abs(x.youngPa / y.youngPa - 1) < 1e-14);
  const iso = fixture(); iso.stiffness = { c11: 160e9, c12: 80e9, c44: 40e9, unit: 'Pa' };
  const first = await deriveCubicDirectionalYoung(iso, hash); iso.direction = [1,1,1];
  const second = await deriveCubicDirectionalYoung(iso, hash);
  assert.ok(Math.abs(first.youngPa / second.youngPa - 1) < 1e-14);
  for (const mutate of [v => v.direction = [0,0,0], v => v.direction = [1,0.5,0],
    v => v.stiffness.c11 = v.stiffness.c12, v => v.stiffness.c44 = -1,
    v => v.source.sha256 = 'unknown', v => v.frame = 'laboratory', v => v.stiffness.unit = 'GPa']) {
    const input = fixture(); mutate(input); await assert.rejects(() => deriveCubicDirectionalYoung(input, hash));
  }
});
