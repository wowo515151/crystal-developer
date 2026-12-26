import assert from 'node:assert/strict';
import { computeRetainedStateDensityProductSHA256, inspectRetainedStateDensityMetadata } from '../packages/data/src/retained-state-density-metadata.ts';
import { inspectDeclaredBandRows, inspectDeclaredSpinorProjection } from '../packages/data/src/retained-cell-correspondence.ts';
import { inspectRetainedStateDensityForSelected } from '../apps/headless/src/retained-state-density.ts';
import { inspectRetainedStateDensity } from '../packages/sdk/src/retained-state-density-native.mjs';
import { buildSyntheticRetainedStateDensity, inspectBoundRetainedStateDensity, getRetainedStateDensityPlaneCells,
  renderRetainedStateDensityPlane } from '../apps/web/owned-workbench/electron-motion-inspector.mjs';

const lattice = [[2,0,0],[0.5,3,0],[0.2,0.3,4]];
const retained = { id: 'retained:test-nonorth-si', periodic: [true,true,true], lattice: { vectors: lattice },
  sites: [{ id: 'site:si:1', fractional: [0,0,0], species: [{ element: 'Si', occupancy: 1 }] }],
  provenance: { sources: [{ originalRecord: 'source:synthetic-si' }] } };
const pin = { structureSHA256: 'a'.repeat(64), pack: { id: 'pack:test', version: '1', manifestSHA256: 'b'.repeat(64), catalogueHash: 'c'.repeat(64) } };
const selected = { structure: retained, structureSHA256: pin.structureSHA256, pack: pin.pack, sources: [] };
assert.equal(typeof inspectRetainedStateDensity, 'function');
const externalCell = { structureId: retained.id, sourceRecord: 'source:synthetic-si', periodic: [true,true,true],
  lattice: { unit: 'angstrom', convention: 'row_vectors', vectors: lattice },
  sites: [{ id: 'site:si:1', element: 'Si', fractional: [0,0,0] }] };
const assignments = [{ orbitalIndex: 1, siteId: 'site:si:1', externalSite: 1, label: 's', evidence: 'authored synthetic mapping' }];
const binding = inspectDeclaredBandRows(retained, pin, externalCell, assignments).binding;
const projection = { binding, convention: 'spinor-total-fractions@2', projectionSemantics: 'exclusive-total-spinor-fractions',
  spinRepresentation: 'total-spinor-no-axis', wavevectorConvention: 'fractional-reciprocal-3d', energyUnit: 'eV',
  energyZero: 'synthetic-zero', sourceEvidence: { calculationId: 'synthetic:calc-si', fileSHA256: 'd'.repeat(64), note: 'Synthetic source identity only.' },
  rows: [{ k: [0.25,0.0,0.125], band: 3, energy: -0.4, fractions: [0.7] }] };
const projectionReport = (overrides = {}) => ({ schema: 'declared-projected-bands@2', structureId: retained.id,
  structureSHA256: pin.structureSHA256, pack: pin.pack, basis: { decision: 'complete-unverified' }, binding,
  status: 'supplied-unverified', convention: 'spinor-total-fractions@2', spinRepresentation: 'total-spinor-no-axis',
  energyUnit: 'eV', energyZero: 'synthetic-zero', wavevectorConvention: 'fractional-reciprocal-3d',
  sourceEvidence: projection.sourceEvidence, entries: [{ k: [0.25,0.0,0.125], band: 3, energy: -0.4, fractions: [0.7], total: 0.7, omittedWeight: 0.3 }],
  groups: [], modelAdmissionCount: 0, scope: 'Synthetic metadata only.', ...overrides });
const volume = 24;
const baseProduct = () => ({ schema: 'declared-real-space-state-density@1', semantics: 'single-isolated-spinor-state-probability-density',
  structureId: retained.id, structureSHA256: pin.structureSHA256, pack: pin.pack,
  frame: { id: `${retained.id}:crystal-cartesian`, coordinateUnit: 'angstrom', originAngstrom: [0.25,-0.5,1],
    latticeVectorsAngstrom: lattice.map(row => [...row]) },
  state: { calculationId: 'synthetic:calc-si', electronicSourceSHA256: 'd'.repeat(64), kFractional: [0.25,0,0.125],
    bandIndex: 3, energyEV: -0.4, energyUnit: 'eV', energyZero: 'synthetic-zero',
    spinRepresentation: 'total-spinor-no-axis', multiplicity: 1, degeneracyState: 'nondegenerate',
    stateKind: 'isolated-single-state', reciprocalConvention: 'includes-2pi' },
  grid: { dimensions: [2,2,2], order: 'x-fastest-periodic-half-open@1', pointSampling: 'cell-centered',
    unit: 'angstrom^-3', values: Array(8).fill(1/volume) } });
async function seal(product) { product.productSHA256 = await computeRetainedStateDensityProductSHA256(product); return product; }
const request = { sampleIndices: [0,7], plane: { axis: 1, index: 0 } };
const direct = async (product, extra = {}) => inspectRetainedStateDensityMetadata({ selection: {
  structure: selected.structure, structureSHA256: selected.structureSHA256, pack: selected.pack },
  projectionReport: projectionReport(), product, request, ...extra });

const product = await seal(baseProduct());
const result = await direct(product);
assert.equal(result.status, 'normalization-consistent-unverified');
assert.equal(result.independentVerification, false);
assert.equal(result.physicalQualification, false);
assert.equal(result.state.volumetricProductSHA256, product.productSHA256);
assert.notEqual(result.state.volumetricProductSHA256, result.state.electronicSourceSHA256);
assert.equal(result.grid.integral, 1);
assert.deepEqual(result.requestedSamples.map(x => x.flatIndex), [0,7]);
assert.deepEqual(result.requestedSamples[0].fractional, [0.25,0.25,0.25]);
assert.ok(result.requestedSamples[0].cartesianAngstrom.every((x,i) => Math.abs(x-[0.925,0.325,2][i]) < 1e-12));
assert.deepEqual(result.plane.remainingAxes, [0,2]);
assert.deepEqual(result.plane.samples.map(x => x.flatIndex), [0,1,4,5]);

const blocked = async (name, change, expected) => {
  const candidate = await seal(change(baseProduct()));
  const report = await direct(candidate);
  assert.equal(report.status, 'withheld', name);
  assert.ok(report.reasons.includes(expected), `${name}: ${report.reasons.join(',')}`);
};
await blocked('wrong structure', p => ({ ...p, structureId: 'retained:other' }), 'density-product-retained-selection-mismatch');
await blocked('wrong pack', p => ({ ...p, pack: { ...p.pack, manifestSHA256: 'e'.repeat(64) } }), 'density-product-retained-selection-mismatch');
await blocked('wrong axes', p => ({ ...p, frame: { ...p.frame, latticeVectorsAngstrom: [p.frame.latticeVectorsAngstrom[1],p.frame.latticeVectorsAngstrom[0],p.frame.latticeVectorsAngstrom[2]] } }), 'density-lattice-does-not-match-retained-structure');
await blocked('wrong array order', p => ({ ...p, grid: { ...p.grid, order: 'z-fastest@1' } }), 'density-grid-descriptor-invalid');
await blocked('periodic endpoint convention', p => ({ ...p, grid: { ...p.grid, order: 'periodic-inclusive-endpoint@1' } }), 'density-grid-descriptor-invalid');
await blocked('wrong grid count', p => ({ ...p, grid: { ...p.grid, values: p.grid.values.slice(1) } }), 'density-grid-shape-or-product-count-mismatch');
await blocked('negative density', p => ({ ...p, grid: { ...p.grid, values: [-1,...p.grid.values.slice(1)] } }), 'density-values-must-be-finite-nonnegative-scalars');
await blocked('normalization mismatch', p => ({ ...p, grid: { ...p.grid, values: p.grid.values.map(x => 2*x) } }), 'declared-grid-not-normalized-to-single-state-probability');
await blocked('multiple state', p => ({ ...p, state: { ...p.state, multiplicity: 2, degeneracyState: 'degenerate' } }), 'density-state-must-be-one-isolated-total-spinor-band');
await blocked('wrong electronic source', p => ({ ...p, state: { ...p.state, electronicSourceSHA256: 'f'.repeat(64) } }), 'density-electronic-source-or-energy-zero-mismatch');
await blocked('wrong calculation identity', p => ({ ...p, state: { ...p.state, calculationId: 'synthetic:other-calculation' } }), 'density-electronic-source-or-energy-zero-mismatch');
await blocked('wrong energy row', p => ({ ...p, state: { ...p.state, energyEV: -0.3 } }), 'density-state-row-missing-ambiguous-or-degenerate');
await blocked('wrong reciprocal convention', p => ({ ...p, state: { ...p.state, reciprocalConvention: 'excludes-2pi' } }), 'density-state-must-be-one-isolated-total-spinor-band');
await blocked('wrong frame', p => ({ ...p, frame: { ...p.frame, id: 'synthetic:other-frame' } }), 'density-frame-or-lattice-invalid');
await blocked('total charge', p => ({ ...p, semantics: 'total-charge-density' }), 'unknown-or-unsupported-density-semantics');
await blocked('pseudocharge', p => ({ ...p, semantics: 'arbitrary-pseudocharge' }), 'unknown-or-unsupported-density-semantics');
await blocked('spin magnetization', p => ({ ...p, semantics: 'spin-magnetization-density' }), 'unknown-or-unsupported-density-semantics');
await blocked('Wannier density', p => ({ ...p, semantics: 'wannier-density' }), 'unknown-or-unsupported-density-semantics');
await blocked('motion claim field', p => ({ ...p, state: { ...p.state, velocityMetersPerSecond: [0,0,0] } }), 'density-state-must-be-one-isolated-total-spinor-band');
const badDigest = { ...product, productSHA256: '9'.repeat(64) };
const digestMismatch = await direct(badDigest);
assert.ok(digestMismatch.reasons.includes('volumetric-product-digest-mismatch'));
const badRequest = await inspectRetainedStateDensityMetadata({ selection: { structure: selected.structure,
  structureSHA256: selected.structureSHA256, pack: selected.pack }, projectionReport: projectionReport(), product,
  request: { sampleIndices: [0,0], plane: { axis: 1, index: 0 } } });
assert.ok(badRequest.reasons.includes('requested-grid-sample-or-plane-index-invalid'));
const foreignProjection = await direct(product, { projectionReport: projectionReport({
  structureSHA256: 'f'.repeat(64), basis: { decision: 'blocked' } }) });
assert.ok(foreignProjection.reasons.includes('selected-v2-projection-does-not-match-retained-cell'));

const consumer = await inspectRetainedStateDensityForSelected(selected, {
  structureId: retained.id, structureSHA256: pin.structureSHA256, pack: pin.pack, externalCell, assignments,
  projection, product, request
});
assert.equal(consumer.status, 'normalization-consistent-unverified');
assert.equal(consumer.projectionReport.status, 'supplied-unverified');
const consumerWithBadDigest = await inspectRetainedStateDensityForSelected(selected, {
  structureId: retained.id, structureSHA256: pin.structureSHA256, pack: pin.pack, externalCell, assignments,
  projection, product: badDigest, request
});
assert.equal(consumerWithBadDigest.status, 'withheld');
assert.equal(consumerWithBadDigest.projectionReport.status, 'supplied-unverified');
const inspectedV2 = inspectDeclaredSpinorProjection(retained, pin, externalCell, assignments, projection);
const duplicateEnergy = { ...projection.rows[0], band:4 };
const tied = inspectDeclaredSpinorProjection(retained, pin, externalCell, assignments,
  { ...projection, rows:[...projection.rows, duplicateEnergy] });
const ambiguous = await direct(product, {projectionReport:tied});
assert.equal(ambiguous.status,'withheld');
assert.ok(ambiguous.reasons.includes('density-state-row-missing-ambiguous-or-degenerate'));
await assert.rejects(buildSyntheticRetainedStateDensity(selected,tied,tied.entries[0]), /nondegenerate/);
const elsewhere = inspectDeclaredSpinorProjection(retained, pin, externalCell, assignments,
  { ...projection, rows:[...projection.rows, {...duplicateEnergy,k:[0,0,0]}] });
assert.equal((await direct(product,{projectionReport:elsewhere})).status,'normalization-consistent-unverified');
const contradictory = { ...inspectedV2, entries:[...inspectedV2.entries,{...inspectedV2.entries[0],energy:0.5}] };
assert.equal((await direct(product,{projectionReport:contradictory})).status,'withheld');
const workbenchExample = await buildSyntheticRetainedStateDensity(selected, inspectedV2, inspectedV2.entries[0]);
const workbenchCheck = await inspectBoundRetainedStateDensity(workbenchExample.product, workbenchExample.request, selected, inspectedV2);
assert.equal(workbenchCheck.status, 'normalization-consistent-unverified');
assert.equal(workbenchCheck.grid.normalizationResidual, workbenchCheck.grid.integral - 1);
const geometry = getRetainedStateDensityPlaneCells(workbenchCheck);
assert.equal(geometry.cells.length, 16);
assert.equal(geometry.axes[0].label, 'a');
assert.equal(geometry.axes[1].label, 'b');
assert.ok(Math.abs(geometry.projectedSecondAlongFirstAngstrom - 0.5) < 1e-12);
assert.ok(geometry.cells.every(cell => cell.corners.length === 4 && cell.corners.every(corner =>
  corner.cartesianAngstrom.length === 3 && corner.projectedAngstrom.length === 2)));
class ElementStub {
  constructor(name) { this.name = name; this.children = []; this.attributes = {}; this.textContent = ''; }
  append(child) { this.children.push(child); }
  replaceChildren(...children) { this.children = children; }
  setAttribute(name, value) { this.attributes[name] = value; }
}
const previousDocument = globalThis.document;
globalThis.document = { createElementNS: (_namespace, name) => new ElementStub(name) };
try {
  const svg = new ElementStub('svg');
  assert.equal(renderRetainedStateDensityPlane(svg, workbenchCheck), true);
  assert.equal(svg.children.filter(child => child.name === 'polygon').length, 16);
  assert.ok(svg.children.filter(child => child.name === 'polygon').every(child => child.attributes['aria-label'].includes('angstrom^-3')));
  const tooLarge = structuredClone(workbenchCheck);
  tooLarge.plane.samples = Array(1025).fill(tooLarge.plane.samples[0]);
  assert.equal(renderRetainedStateDensityPlane(svg, tooLarge), false);
  assert.equal(svg.children.length, 0);
} finally {
  if (previousDocument === undefined) delete globalThis.document;
  else globalThis.document = previousDocument;
}
console.log('Retained density checks passed for single-state isolation, normalization, non-orthogonal SVG geometry and the DOM limit.');
