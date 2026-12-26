import assert from 'node:assert/strict';
import { inspectDeclaredBandRows, inspectDeclaredSpinorProjection, reviewDeclaredOrbitalBasis,
  } from '../packages/data/src/retained-cell-correspondence.ts';
import { matchElectronMotionClaimToProjection } from '../packages/data/src/electron-motion-claim-metadata.ts';
import { inspectRetainedElectronMotionClaim } from '../apps/headless/src/electron-motion-claim.ts';
import { dispatchElectronMotionClaimAgent } from '../packages/sdk/src/electron-motion-claim-agent.mjs';
import { buildSyntheticElectronMotionClaim, inspectBoundElectronMotionClaim } from '../apps/web/owned-workbench/electron-motion-inspector.mjs';

const retained = { id: 'retained:test-si', periodic: [true,true,true],
  lattice: { vectors: [[4,0,0],[0,4,0],[0,0,4]] },
  sites: [{ id: 'site:si:1', fractional: [0,0,0], species: [{ element: 'Si', occupancy: 1 }] }],
  provenance: { sources: [{ originalRecord: 'source:test-si' }] } };
const externalCell = { structureId: retained.id, sourceRecord: 'source:test-si', periodic: [true,true,true],
  lattice: { unit: 'angstrom', convention: 'row_vectors', vectors: [[4,0,0],[0,4,0],[0,0,4]] },
  sites: [{ id: 'site:si:1', element: 'Si', fractional: [0,0,0] }] };
const assignments = [{ orbitalIndex: 1, siteId: 'site:si:1', externalSite: 1, label: 's', evidence: 'synthetic basis' }];
const pin = { structureSHA256: 'a'.repeat(64), pack: { id: 'pack:test', version: '1', manifestSHA256: 'b'.repeat(64) } };
const basis = reviewDeclaredOrbitalBasis(retained, externalCell, assignments);
const binding = inspectDeclaredBandRows(retained, pin, externalCell, assignments).binding;
const context = { crystalId: retained.id, crystalSHA256: pin.structureSHA256, sourceId: 'synthetic:motion-source',
  sourceSHA256: 'c'.repeat(64), sourceEvidenceNote: 'Synthetic source note.', referenceFrameId: 'synthetic:frame',
  frameKind: 'crystal-cartesian', kCartesian: [Math.PI/8,0,0], reciprocalUnit: 'angstrom^-1', reciprocalConvention: 'includes-2pi',
  energyZero: 'synthetic zero', stateId: 'synthetic:band-4-state', bandIndex: 4, spinConvention: 'total-spinor',
  spinState: 'total-spinor-no-axis', pathOnly: false, degeneracyState: 'nondegenerate',
  stateContinuity: 'isolated-away-from-crossings', continuityEvidence: 'Synthetic isolated state declaration.' };
const projection = { binding, convention: 'spinor-total-fractions@2', projectionSemantics: 'exclusive-total-spinor-fractions',
  spinRepresentation: 'total-spinor-no-axis', wavevectorConvention: 'fractional-reciprocal-3d', energyUnit: 'eV',
  energyZero: context.energyZero, sourceEvidence: { calculationId: context.sourceId, fileSHA256: context.sourceSHA256,
    note: context.sourceEvidenceNote }, rows: [{ band: 4, k: [0.25,0,0], energy: 0.4, fractions: [0.75] }] };
const projectionReport = inspectDeclaredSpinorProjection(retained, pin, externalCell, assignments, projection);
assert.equal(projectionReport.status, 'supplied-unverified');
assert.equal(matchElectronMotionClaimToProjection(context, projectionReport, retained, pin.structureSHA256).status, 'matched');
const selected = { structure: retained, structureSHA256: pin.structureSHA256, pack: pin.pack };
const syntheticMotion = buildSyntheticElectronMotionClaim(selected, projectionReport, projectionReport.entries[0]);
const integratedMotion = inspectBoundElectronMotionClaim(syntheticMotion, selected, projectionReport);
assert.equal(integratedMotion.status, 'matched');
assert.equal(integratedMotion.report.status, 'arithmetic-consistent');
assert.equal(integratedMotion.projectionMatch.status, 'matched');
assert.ok(integratedMotion.report.finiteDifferenceGradientEVAngstrom.every((value,index) =>
  Math.abs(value - [0.2,-0.1,0.3][index]) < 1e-12));
const wrongMaterial = structuredClone(syntheticMotion);
wrongMaterial.context.crystalSHA256 = 'd'.repeat(64);
const wrongMaterialResult = inspectBoundElectronMotionClaim(wrongMaterial, selected, projectionReport);
assert.equal(wrongMaterialResult.status, 'withheld');
assert.ok(wrongMaterialResult.projectionMatch.reasons.includes('claim-crystal-or-structure-hash-mismatch'));
const wrongBand = structuredClone(syntheticMotion);
wrongBand.context.bandIndex = 5; wrongBand.context.stateId = 'synthetic:band-5-state';
wrongBand.gradient.context = wrongBand.context; wrongBand.velocity.context = wrongBand.context;
for (const sample of wrongBand.finiteDifferences) sample.context = wrongBand.context;
const wrongBandResult = inspectBoundElectronMotionClaim(wrongBand, selected, projectionReport);
assert.equal(wrongBandResult.report.status, 'arithmetic-consistent');
assert.equal(wrongBandResult.status, 'withheld');
assert.ok(wrongBandResult.projectionMatch.reasons.includes('projection-k-or-band-mismatch'));
const rejected = (ctx, report = projectionReport, reason) => {
  const result = matchElectronMotionClaimToProjection(ctx, report, retained, pin.structureSHA256);
  assert.equal(result.status, 'withheld');
  assert.ok(result.reasons.includes(reason), result.reasons.join(','));
};
rejected({ ...context, crystalId: 'retained:other-material' }, projectionReport, 'claim-crystal-or-structure-hash-mismatch');
rejected({ ...context, crystalSHA256: 'd'.repeat(64) }, projectionReport, 'claim-crystal-or-structure-hash-mismatch');
rejected({ ...context, kCartesian: [0.05,0,0] }, projectionReport, 'projection-k-or-band-mismatch');
rejected({ ...context, bandIndex: 5 }, projectionReport, 'projection-k-or-band-mismatch');
rejected({ ...context, spinConvention: 'collinear', spinState: 'up' }, projectionReport, 'spin-convention-mismatch');
rejected({ ...context, energyZero: 'different zero' }, projectionReport, 'energy-zero-mismatch');
rejected({ ...context, sourceSHA256: 'd'.repeat(64) }, projectionReport, 'projection-source-evidence-mismatch');
const shiftedCell = { ...externalCell, lattice: { ...externalCell.lattice, vectors: [[5,0,0],[0,4,0],[0,0,4]] } };
const shiftedBasis = reviewDeclaredOrbitalBasis(retained, shiftedCell, assignments);
rejected(context, { ...projectionReport, basis: shiftedBasis }, 'projection-cell-or-basis-unavailable:cell-basis-mismatch');
// The projection may omit degeneracyGroup even when the reported energies coincide.
const withNeighbour = (k, energy) => inspectDeclaredSpinorProjection(retained, pin, externalCell, assignments, {
  ...projection, rows: [...projection.rows, { band: 5, k, energy, fractions: [0.25] }]
});
const tied = withNeighbour([0.25,0,0], 0.4);
rejected(context, tied, 'projection-energy-tie-unresolved');
rejected({ ...context, bandIndex: 5 }, tied, 'projection-energy-tie-unresolved');
const tiedResult = inspectBoundElectronMotionClaim(syntheticMotion, selected, tied);
assert.equal(tiedResult.status, 'withheld');
assert.ok(tiedResult.projectionMatch.reasons.includes('projection-energy-tie-unresolved'));
for (const other of [withNeighbour([0.24,0,0], 0.4), withNeighbour([0.25,0,0], 0.401)]) {
  assert.equal(matchElectronMotionClaimToProjection(context, other, retained, pin.structureSHA256).status, 'matched');
}
const grouped = inspectDeclaredSpinorProjection(retained, pin, externalCell, assignments, { ...projection,
  rows: [{ ...projection.rows[0], degeneracyGroup: { id: 'synthetic:degenerate', multiplicity: 2, complete: true, memberIndex: 1 } },
    { band: 5, k: [0.25,0,0], energy: 0.4, fractions: [0.25],
      degeneracyGroup: { id: 'synthetic:degenerate', multiplicity: 2, complete: true, memberIndex: 2 } }] });
rejected(context, grouped, 'projection-state-degenerate');
const groupedExample = buildSyntheticElectronMotionClaim(selected, grouped, grouped.entries[0]);
const groupedResult = inspectBoundElectronMotionClaim(groupedExample, selected, grouped);
assert.equal(groupedResult.status, 'withheld');
assert.ok(groupedResult.report.reasons.includes('degenerate-or-unknown-state'));
assert.ok(groupedResult.projectionMatch.reasons.includes('projection-state-degenerate'));
const legacyBinding = inspectDeclaredBandRows(retained, pin, externalCell, assignments);
const legacy = inspectDeclaredBandRows(retained, pin, externalCell, assignments, { binding: legacyBinding.binding,
  convention: 'exclusive-diagonal-fractions@1', energyUnit: 'eV', energyZero: context.energyZero,
  evidence: context.sourceEvidenceNote, rows: [{ band: 4, k: [0.25,0,0], spin: 'up', energy: 0.4, weights: [0.7] }] });
rejected({ ...context, spinConvention: 'collinear', spinState: 'up' }, legacy, 'v1-projection-source-hash-unavailable');

await assert.rejects(inspectRetainedElectronMotionClaim({ invalid: true }), error => error.code === 'VALIDATION_FAILED');
const invalidAgent = JSON.parse(await dispatchElectronMotionClaimAgent(JSON.stringify({ protocolVersion: 1,
  requestId: 'inert-route-control', method: 'catalogue.inspect-electron-motion-claim', arguments: [{ invalid: true }] })));
assert.equal(invalidAgent.ok, false);
assert.equal(invalidAgent.error.code, 'VALIDATION_FAILED');
console.log('retained electron motion binding: isolated rows, tied energies and route guards passed');
