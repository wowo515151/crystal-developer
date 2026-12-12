import assert from 'node:assert/strict';
import test from 'node:test';
import { molstarTMAlignExample } from '../dataviewer/solvers/adapters/molstar-tmalign-example.mjs';
import { molstarTMAlignLimits, validateMolstarTMAlignInput, validateMolstarTMAlignPairs } from '../dataviewer/solvers/adapters/molstar-tmalign-contract.mjs';

test('C-alpha coordinate input is copied, frozen and bounded', () => {
  const source = structuredClone(molstarTMAlignExample.input);
  const result = validateMolstarTMAlignInput(source);
  assert.equal(result.referenceCoordinatesAngstrom.length, 46);
  assert.equal(Object.isFrozen(result.referenceCoordinatesAngstrom), true);
  assert.equal(Object.isFrozen(result.referenceCoordinatesAngstrom[0]), true);
  assert.deepEqual(result.movingCoordinatesAngstrom, source.movingCoordinatesAngstrom);
  assert.match(molstarTMAlignExample.provenance, /project-owned 1CRN chain A C-alpha fixture/u);
});

test('coordinate schema rejects extras, sparse triples, invalid numbers and oversized traces', () => {
  const good = molstarTMAlignExample.input;
  assert.throws(() => validateMolstarTMAlignInput({ ...good, sequence: 'not accepted' }), /exactly/u);
  assert.throws(() => validateMolstarTMAlignInput({ referenceCoordinatesAngstrom: [[0, 0, 0], [, 1, 2], [1, 2, 3]], movingCoordinatesAngstrom: good.movingCoordinatesAngstrom }), /triple/u);
  assert.throws(() => validateMolstarTMAlignInput({ referenceCoordinatesAngstrom: [[0, 0, 0], [1, 2, 3], [Number.NaN, 0, 1]], movingCoordinatesAngstrom: good.movingCoordinatesAngstrom }), /finite/u);
  assert.throws(() => validateMolstarTMAlignInput({ referenceCoordinatesAngstrom: Array.from({ length: molstarTMAlignLimits.maximumPointsPerTrace + 1 }, () => [0, 0, 0]), movingCoordinatesAngstrom: good.movingCoordinatesAngstrom }), /64/u);
  assert.throws(() => validateMolstarTMAlignInput({ referenceCoordinatesAngstrom: [[0, 0, 0], [1, 0, 0]], movingCoordinatesAngstrom: good.movingCoordinatesAngstrom }), /3–64/u);
});

test('data accessors are refused before a worker request can be constructed', () => {
  const request = { ...molstarTMAlignExample.input };
  Object.defineProperty(request, 'movingCoordinatesAngstrom', { enumerable: true, get() { throw new Error('must not read'); } });
  assert.throws(() => validateMolstarTMAlignInput(request), /data fields/u);
});

test('alignment arrays are paired and reconciled with alignedLength without guessing gap sentinels', () => {
  assert.deepEqual(validateMolstarTMAlignPairs({ alignedLength: 3, alignmentA: [0, 2, 3], alignmentB: new Int32Array([1, 2, 4]) }, 4, 5), [[0, 1], [2, 2], [3, 4]]);
  assert.throws(() => validateMolstarTMAlignPairs({ alignedLength: 3, alignmentA: [0, 2], alignmentB: [0, 1, 2] }, 4, 4), /exactly alignedLength/u);
  assert.throws(() => validateMolstarTMAlignPairs({ alignedLength: 3, alignmentA: [0, 1, 2], alignmentB: [0, -1, 2] }, 4, 4), /sentinel semantics/u);
  assert.throws(() => validateMolstarTMAlignPairs({ alignedLength: 4, alignmentA: [0, 1, 2, 3], alignmentB: [0, 1, 2, 3] }, 3, 4), /coordinate counts/u);
});
