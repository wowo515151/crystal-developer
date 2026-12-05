import test from 'node:test';
import assert from 'node:assert/strict';
import { validateGeometryInput } from '../solver-pipeline/occ-runtime/occ-gfn2-adapter.mjs';

test('OCC pilot accepts bounded flat-coordinate geometry and charge', () => {
  const value = validateGeometryInput({ geometry: { elements: ['O', 'H', 'H'], coordinates: [0, 0, 0, 0.96, 0, 0, -0.24, 0.93, 0] }, charge: 0 });
  assert.deepEqual(value.geometry.elements, ['O', 'H', 'H']);
  assert.ok(value.geometry.coordinates instanceof Float64Array);
  assert.equal(value.charge, 0);
});

test('OCC pilot rejects malformed, oversized and non-finite geometries', () => {
  assert.throws(() => validateGeometryInput({}), /geometry object/u);
  assert.throws(() => validateGeometryInput({ geometry: { elements: ['O'], coordinates: [0, 0] } }), /three values/u);
  assert.throws(() => validateGeometryInput({ geometry: { elements: ['Xx'], coordinates: [0, 0, 0] } }), /element outside/u);
  assert.throws(() => validateGeometryInput({ geometry: { elements: ['O'], coordinates: [Infinity, 0, 0] } }), /finite/u);
  assert.throws(() => validateGeometryInput({ geometry: { elements: Array(31).fill('H'), coordinates: Array(93).fill(0) } }), /between 1 and 30/u);
  assert.throws(() => validateGeometryInput({ geometry: { elements: ['O'], coordinates: [0, 0, 0] }, charge: 1 }), /neutral/u);
  assert.throws(() => validateGeometryInput({ geometry: { elements: ['O', 'O'], coordinates: [0, 0, 0, 1.2, 0, 0] }, uhf: 2 }), /closed-shell/u);
  assert.throws(() => validateGeometryInput({ geometry: { elements: ['O'], coordinates: [0, 0, 0], coordinateUnits: 'bohr' } }), /angstrom/u);
  assert.throws(() => validateGeometryInput({ geometry: { elements: ['O'], coordinates: [0, 0, 0] }, method: 'GFN1-xTB' }), /Unsupported GFN2 input field/u);
});
