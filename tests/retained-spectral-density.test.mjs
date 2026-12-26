import assert from 'node:assert/strict';
import { inspectRetainedSpectralDensityMetadata } from '../packages/data/src/retained-spectral-density-metadata.ts';
import { inspectRetainedSpectralDensity } from '../packages/sdk/src/retained-spectral-density-native.mjs';

const structure = { id: 'retained:synthetic-si', lattice: { vectors: [[3,0,0],[0,3,0],[0,0,3]] } };
const pack = { id: 'pack:synthetic', version: '1', manifestSHA256: 'a'.repeat(64), catalogueHash: 'b'.repeat(64) };
const selection = { structure, structureSHA256: 'c'.repeat(64), pack };
const binding = 'synthetic orbital-order-binding';
const projectionReport = { schema: 'declared-projected-bands@2', status: 'supplied-unverified', structureId: structure.id,
  structureSHA256: selection.structureSHA256, pack, basis: { decision: 'complete-unverified', ordered: [
    { siteId: 'site:si:1', orbitalIndex: 1, label: 's' }, { siteId: 'site:si:1', orbitalIndex: 2, label: 'p' }
  ] }, binding, convention: 'spinor-total-fractions@2', spinRepresentation: 'total-spinor-no-axis', energyUnit: 'eV',
  energyZero: 'synthetic-zero', wavevectorConvention: 'fractional-reciprocal-3d',
  sourceEvidence: { calculationId: 'synthetic:calc', fileSHA256: 'd'.repeat(64), note: 'synthetic' },
  entries: [], groups: [], modelAdmissionCount: 0, scope: 'Synthetic only.' };
function mesh(shape = [2,2,2], reverse = false) {
  const points = [];
  const axes = shape.map(count => Array.from({ length: count }, (_, i) => i/count).map(v => v >= .5 ? v - 1 : v).sort((a,b) => a-b));
  for (const x of axes[0]) for (const y of axes[1]) for (const z of axes[2])
    points.push({ fractionalReciprocal: [x,y,z], weight: 1/(shape[0]*shape[1]*shape[2]) });
  return { kind: 'periodic-3d-mesh', shape, points: reverse ? points.toReversed() : points };
}
const baseProduct = () => ({ schema: 'declared-prebinned-crystal-spectral-density@1',
  semantics: 'total-and-exclusive-diagonal-partial-states-per-eV-per-cell', structureId: structure.id,
  structureSHA256: selection.structureSHA256, pack, binding, calculationId: 'synthetic:calc', sourceFileSHA256: 'd'.repeat(64),
  spinRepresentation: 'total-spinor-no-axis', energy: { unit: 'eV', zero: 'synthetic-zero', edgesEV: [-2,-1,0,2] }, grid: mesh(),
  totalStatesPerEVPerCell: [2,1,0.5], partials: [
    { siteId: 'site:si:1', orbitalIndex: 1, statesPerEVPerCell: [0.5,0.25,0.1] },
    { siteId: 'site:si:1', orbitalIndex: 2, statesPerEVPerCell: [1,0.5,0.2] }
  ] });
const request = { fromEV: -1, toEV: 2, siteId: 'site:si:1', orbitalIndex: 2 };
const inspect = (product = baseProduct(), projection = projectionReport, selectionValue = selection, req = request) =>
  inspectRetainedSpectralDensityMetadata({ selection: selectionValue, projectionReport: projection, product, request: req });
assert.equal(typeof inspectRetainedSpectralDensity, 'function');
const positive = inspect();
assert.equal(positive.status, 'prebinned-interval-inspected-unverified', JSON.stringify(positive));
assert.deepEqual(positive.rows.map(row => [row.lowerEV,row.upperEV,row.totalStatesInBinPerCell,row.selectedStatesInBinPerCell]),
  [[-1,0,1,0.5],[0,2,1,0.4]]);
assert.equal(positive.integrated.totalStatesPerCell, 2);
assert.equal(positive.integrated.selectedStatesPerCell, 0.9);
assert.equal(positive.integrated.omittedFraction, 0.55);
assert.equal(positive.independentVerification, false);
assert.equal(positive.physicalQualification, false);

const blocked = (name, product, expected, projection = projectionReport, req = request) => {
  const report = inspect(product, projection, selection, req);
  assert.equal(report.status, 'withheld', name);
  assert.ok(report.reasons.includes(expected), `${name}: ${report.reasons.join(',')}`);
};
blocked('wrong energy unit', { ...baseProduct(), energy: { ...baseProduct().energy, unit: 'Hartree' } }, 'energy-edges-unit-or-reference-invalid');
blocked('conflicting energy zero', { ...baseProduct(), energy: { ...baseProduct().energy, zero: 'other-zero' } }, 'energy-edges-unit-or-reference-invalid');
blocked('unsorted bins', { ...baseProduct(), energy: { ...baseProduct().energy, edgesEV: [-2,0,-1,2] } }, 'energy-edges-unit-or-reference-invalid');
blocked('interval not exact edges', baseProduct(), 'requested-interval-or-channel-invalid', projectionReport, { ...request, fromEV: -0.5 });
blocked('nonmatching retained cell', { ...baseProduct(), structureId: 'retained:elsewhere' }, 'spectral-product-retained-selection-mismatch');
blocked('wrong v2 basis binding', { ...baseProduct(), binding: 'different binding' }, 'spectral-product-v2-binding-mismatch');
blocked('wrong electronic source', { ...baseProduct(), sourceFileSHA256: 'e'.repeat(64) }, 'spectral-electronic-source-mismatch');
blocked('wrong spin', { ...baseProduct(), spinRepresentation: 'up' }, 'spectral-spin-reference-mismatch');
blocked('duplicate channel', { ...baseProduct(), partials: [...baseProduct().partials, baseProduct().partials[0]] }, 'duplicate-partial-density-channel');
blocked('negative values', { ...baseProduct(), totalStatesPerEVPerCell: [2,-1,0.5] }, 'total-density-bin-count-or-values-invalid');
blocked('overassigned partials', { ...baseProduct(), partials: baseProduct().partials.map(row => ({ ...row, statesPerEVPerCell: [2,1,0.5] })) }, 'exclusive-partials-overassign-total');
blocked('path grid', { ...baseProduct(), grid: { kind: 'path', shape: [2,2,2], points: [] } }, 'weighted-periodic-bulk-grid-invalid');
blocked('altered grid order', { ...baseProduct(), grid: mesh([2,2,2], true) }, 'weighted-grid-point-order-invalid');
blocked('unnormalized mesh', { ...baseProduct(), grid: { ...mesh(), points: mesh().points.map((row,i) => i ? row : { ...row, weight: 0.5 }) } }, 'weighted-periodic-bulk-grid-invalid');
blocked('unbound site and basis channel', { ...baseProduct(), partials: [{ siteId: 'site:other', orbitalIndex: 9, statesPerEVPerCell: [0,0,0] }] }, 'partial-channel-outside-bound-v2-basis');
const sparse = { ...baseProduct(), partials: [] };
blocked('missing partials', sparse, 'partial-density-channel-count-invalid');
const badProjection = { ...projectionReport, structureSHA256: 'f'.repeat(64) };
assert.equal(inspect(baseProduct(), badProjection).status, 'withheld');
const oversized = { ...baseProduct(), totalStatesPerEVPerCell: Array(600).fill(0) };
assert.equal(inspect(oversized).status, 'withheld');
console.log('retained spectral-density metadata: one positive and 17 withheld/invalid controls; direct SDK surface exported');
