import assert from 'node:assert/strict';
import { inspectElectronMotionClaimMetadata } from '../packages/data/src/electron-motion-claim-metadata.ts';

const gradient = [0.125, -0.25, 0.375];
const velocityFactor = 1e-10 / 6.582119569e-16;
const context = {
  crystalId: 'synthetic:si-cell', crystalSHA256: 'a'.repeat(64),
  sourceId: 'synthetic:band-source', sourceSHA256: 'b'.repeat(64), sourceEvidenceNote: 'Synthetic analytic energy table.',
  referenceFrameId: 'synthetic:crystal-cartesian', frameKind: 'crystal-cartesian',
  kCartesian: [0.1, -0.2, 0.05], reciprocalUnit: 'angstrom^-1', reciprocalConvention: 'includes-2pi',
  energyZero: 'synthetic E_F = 0 eV', stateId: 'synthetic:state-7', bandIndex: 7,
  spinConvention: 'total-spinor', spinState: 'total-spinor-no-axis', pathOnly: false,
  degeneracyState: 'nondegenerate', stateContinuity: 'isolated-away-from-crossings',
  continuityEvidence: 'synthetic declaration that the selected state stays isolated over all six samples'
};
const axes = [
  { axisId: 'cart-x', vector: [1,0,0], step: 0.001, stepUnit: 'angstrom^-1' },
  { axisId: 'cart-y', vector: [0,1,0], step: 0.002, stepUnit: 'angstrom^-1' },
  { axisId: 'cart-z', vector: [0,0,1], step: 0.003, stepUnit: 'angstrom^-1' }
];
const build = (which = context, slope = gradient, velocity = slope.map(x => x * velocityFactor), options = {}) => {
  const finiteDifferences = [];
  for (const axis of axes) for (const side of ['plus', 'minus']) {
    const sign = side === 'plus' ? 1 : -1;
    const kCartesian = which.kCartesian.map((x, i) => x + sign * axis.step * axis.vector[i]);
    const energy = 0.7 + slope.reduce((sum, value, index) => sum + value * (kCartesian[index] - which.kCartesian[index]), 0);
    finiteDifferences.push({ context: structuredClone(which), sourceId: which.sourceId, axisId: axis.axisId,
      side, kCartesian, energy, energyUnit: 'eV' });
  }
  const input = { schema: 'electron-motion-claim@1', context: structuredClone(which), axes: structuredClone(axes),
    gradient: { context: structuredClone(which), sourceId: which.sourceId, unit: 'eV*angstrom', components: [...slope] },
    velocity: { context: structuredClone(which), sourceId: which.sourceId, unit: 'm/s', components: [...velocity] },
    finiteDifferences };
  return options.mutate ? options.mutate(input) : input;
};

const report = inspectElectronMotionClaimMetadata(build());
assert.equal(report.status, 'arithmetic-consistent');
assert.deepEqual(report.reasons, []);
assert.equal(report.declaration, 'user-declared');
assert.equal(report.independentVerification, false);
assert.ok(Math.abs(report.velocityFromGradientMetersPerSecond[0] / gradient[0] - 151926.744) < 0.1);
assert.deepEqual(report.finiteDifferenceGradientEVAngstrom.map(x => Number(x.toFixed(9))), gradient);

const excludedContext = { ...context, reciprocalConvention: 'excludes-2pi' };
const excluded = inspectElectronMotionClaimMetadata(build(excludedContext, gradient, gradient.map(x => x * velocityFactor / (2 * Math.PI))));
assert.equal(excluded.status, 'arithmetic-consistent');

const withheld = (input, reason) => {
  const value = inspectElectronMotionClaimMetadata(input);
  assert.equal(value.status, 'withheld');
  assert.ok(value.reasons.includes(reason), value.reasons.join(','));
};
withheld(build(context, gradient, gradient.map(x => -x * velocityFactor)), 'declared-velocity-sign-or-scale-mismatch');
withheld(build({ ...context, reciprocalConvention: 'excludes-2pi' }), 'declared-velocity-sign-or-scale-mismatch');
withheld(build(context, gradient, gradient.map(x => x * velocityFactor), { mutate: input => {
  const row = input.finiteDifferences.find(x => x.axisId === 'cart-x' && x.side === 'plus');
  row.energy = 0.7 - gradient[0] * axes[0].step;
  return input;
} }), 'finite-difference-gradient-mismatch');
withheld(build(context, gradient, gradient.map(x => x * velocityFactor), { mutate: input => {
  input.finiteDifferences[0].kCartesian[0] -= 2 * axes[0].step;
  return input;
} }), 'energy-sample-direction-or-sign-mismatch');
withheld(build({ ...context, pathOnly: true }), 'path-only-data-insufficient');
withheld(build({ ...context, degeneracyState: 'degenerate' }), 'degenerate-or-unknown-state');
withheld(build(context, gradient, gradient.map(x => x * velocityFactor), { mutate: input => {
  input.velocity.context.sourceSHA256 = 'c'.repeat(64);
  return input;
} }), 'velocity-source-frame-state-unit-or-context-mismatch');
withheld(build(context, gradient, gradient.map(x => x * velocityFactor), { mutate: input => {
  input.gradient.context.referenceFrameId = 'other:cartesian-frame';
  return input;
} }), 'gradient-source-frame-state-unit-or-context-mismatch');
withheld(build(context, gradient, gradient.map(x => x * velocityFactor), { mutate: input => {
  input.finiteDifferences[0].context.energyZero = 'different zero';
  return input;
} }), 'malformed-or-mismatched-energy-sample');
withheld(build(context, gradient, gradient.map(x => x * velocityFactor), { mutate: input => {
  input.velocity.unit = 'angstrom/second';
  return input;
} }), 'velocity-source-frame-state-unit-or-context-mismatch');
withheld(build(context, gradient, gradient.map(x => x * velocityFactor), { mutate: input => {
  input.finiteDifferences.pop();
  return input;
} }), 'six-plus-minus-energy-samples-required');
withheld(build(context, gradient, gradient.map(x => x * velocityFactor), { mutate: input => {
  input.finiteDifferences[1] = structuredClone(input.finiteDifferences[0]);
  return input;
} }), 'duplicate-plus-minus-sample');
withheld(build(context, gradient, gradient.map(x => x * velocityFactor), { mutate: input => {
  input.axes[2].step = 0;
  return input;
} }), 'malformed-or-duplicate-axis-or-step');
withheld(build(context, gradient, gradient.map(x => x * velocityFactor), { mutate: input => {
  input.axes[1].vector = [1,0,0];
  return input;
} }), 'reciprocal-axes-not-orthogonal');
withheld(build({ ...context, stateContinuity: 'crossing-ambiguous' }), 'crossing-or-ambiguous-state-continuity');
withheld(build({ ...context, spinConvention: 'unknown-spin', spinState: 'up' }), 'unknown-or-inconsistent-spin-convention');
console.log('electron motion claim metadata: 2 positive, 16 withheld controls');
