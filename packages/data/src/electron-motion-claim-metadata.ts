import { inspectJson } from '../../contracts/src/json.ts';

// CODATA 2022 reduced Planck constant in eV s; 1 eV Å / ħ ≈ 151926.7 m/s.
const HBAR_EV_S = 6.582119569e-16;
const ANGSTROM_M = 1e-10;
const TWO_PI = 2 * Math.PI;
const TOLERANCE = Object.freeze({
  axisNormAbsolute: 1e-8,
  axisOrthogonalityAbsolute: 1e-8,
  reciprocalPointAbsoluteAngstromInverse: 1e-10,
  minimumStepAngstromInverse: 1e-5,
  maximumStepAngstromInverse: 0.05,
  gradientAbsoluteEVAngstrom: 1e-6,
  velocityAbsoluteMetersPerSecond: 1e3,
});

const exact = (value: unknown, fields: string): value is Record<string, any> =>
  !!value && typeof value === 'object' && !Array.isArray(value) &&
  Object.keys(value).sort().join(',') === fields;
const tuple = (value: unknown): value is number[] => Array.isArray(value) && value.length === 3 &&
  value.every(item => typeof item === 'number' && Number.isFinite(item));
const label = (value: unknown, max = 256): value is string => typeof value === 'string' && value.length > 0 &&
  value.length <= max && value === value.trim() && !/[\x00-\x1f\x7f]/.test(value);
function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') {
    const row = value as Record<string, unknown>;
    return '{' + Object.keys(row).sort().map(key => JSON.stringify(key) + ':' + canonical(row[key])).join(',') + '}';
  }
  return JSON.stringify(value);
}

export interface ElectronMotionClaimReport {
  readonly schema: 'electron-motion-claim-check@1';
  readonly status: 'arithmetic-consistent' | 'withheld';
  readonly reasons: readonly string[];
  readonly context: unknown;
  readonly declaredGradientEVAngstrom?: readonly number[];
  readonly finiteDifferenceGradientEVAngstrom?: readonly number[];
  readonly gradientResidualEVAngstrom?: readonly number[];
  readonly velocityFromGradientMetersPerSecond?: readonly number[];
  readonly velocityFromFiniteDifferencesMetersPerSecond?: readonly number[];
  readonly declaredVelocityMetersPerSecond?: readonly number[];
  readonly velocityResidualMetersPerSecond?: readonly number[];
  readonly tolerance: typeof TOLERANCE;
  readonly declaration: 'user-declared';
  readonly independentVerification: false;
  readonly scope: string;
}

export interface RetainedMotionProjectionMatch {
  readonly status: 'matched' | 'withheld';
  readonly reasons: readonly string[];
  readonly selected?: { readonly bandIndex: number; readonly kFractional: readonly number[];
    readonly energy: number; readonly energyUnit: 'eV'; readonly spin?: string };
  readonly stateIdentity: 'user state ID retained; band, k and convention compared to the supplied projection' | 'not matched';
  readonly sourceEvidence: 'matched-v2-hash-and-source-id' | 'v1-note-only-hash-unavailable' | 'not-matched';
}

/** Match one claim to inspected, user-supplied band evidence in the retained cell frame. */
export function matchElectronMotionClaimToProjection(context: unknown, report: unknown, retained: {
  id: string; lattice: { vectors: number[][] };
}, selectedStructureSHA256: string): RetainedMotionProjectionMatch {
  const reasons: string[] = [];
  const hold = (reason: string) => { if (!reasons.includes(reason)) reasons.push(reason); };
  if (!exact(context, 'bandIndex,continuityEvidence,crystalId,crystalSHA256,degeneracyState,energyZero,frameKind,kCartesian,pathOnly,reciprocalConvention,reciprocalUnit,referenceFrameId,sourceEvidenceNote,sourceId,sourceSHA256,spinConvention,spinState,stateContinuity,stateId')) {
    hold('claim-state-context-unavailable');
    return { status: 'withheld', reasons, stateIdentity: 'not matched', sourceEvidence: 'not-matched' };
  }
  if (!tuple(context.kCartesian) || !Number.isSafeInteger(context.bandIndex) || context.bandIndex < 1 ||
      !['includes-2pi', 'excludes-2pi'].includes(context.reciprocalConvention) || !label(context.energyZero)) {
    hold('claim-state-context-unavailable');
    return { status: 'withheld', reasons, stateIdentity: 'not matched', sourceEvidence: 'not-matched' };
  }
  if (context.crystalId !== retained.id || context.crystalSHA256 !== selectedStructureSHA256)
    hold('claim-crystal-or-structure-hash-mismatch');
  if (!report || typeof report !== 'object' || Array.isArray(report)) hold('inspected-projection-report-unavailable');
  if (reasons.length) return { status: 'withheld', reasons, stateIdentity: 'not matched', sourceEvidence: 'not-matched' };
  const view = report as Record<string, any>;
  const spinor = view.schema === 'declared-projected-bands@2';
  const v1SourceHashUnavailable = !spinor;
  if ((!spinor && view.schema !== 'declared-projected-bands@1') || view.status !== 'supplied-unverified' || !Array.isArray(view.entries))
    hold('inspected-projection-rows-unavailable');
  if (view.basis?.decision !== 'complete-unverified') {
    const reason = view.basis?.mappingReason;
    hold(typeof reason === 'string' && reason ? 'projection-cell-or-basis-unavailable:' + reason : 'projection-basis-unavailable');
  }
  if (view.structureId !== undefined && view.structureId !== retained.id) hold('projection-crystal-mismatch');
  if (view.structureSHA256 !== undefined && view.structureSHA256 !== selectedStructureSHA256) hold('projection-structure-hash-mismatch');
  if (view.energyZero !== context.energyZero) hold('energy-zero-mismatch');
  if (spinor) {
    if (context.spinConvention !== 'total-spinor' || context.spinState !== 'total-spinor-no-axis' ||
        view.spinRepresentation !== 'total-spinor-no-axis') hold('spin-convention-mismatch');
    if (view.sourceEvidence?.calculationId !== context.sourceId || view.sourceEvidence?.fileSHA256 !== context.sourceSHA256 ||
        view.sourceEvidence?.note !== context.sourceEvidenceNote) hold('projection-source-evidence-mismatch');
  } else {
    if (context.spinConvention !== 'collinear' || !['up', 'down'].includes(context.spinState)) hold('v1-projection-spin-channel-not-explicitly-matched');
    if (view.evidence !== context.sourceEvidenceNote) hold('projection-evidence-note-mismatch');
    // V1 contains a text note only; keep checking band, k and spin without claiming a source-hash match.
  }
  if (!Array.isArray(retained.lattice?.vectors) || retained.lattice.vectors.length !== 3 ||
      retained.lattice.vectors.some(row => !tuple(row))) hold('retained-reciprocal-cell-unavailable');
  if (reasons.length) return { status: 'withheld', reasons, stateIdentity: 'not matched',
    sourceEvidence: spinor ? 'not-matched' : 'v1-note-only-hash-unavailable' };

  const [a, b, c] = retained.lattice.vectors;
  const cross = (u: number[], v: number[]) => [u[1]*v[2]-u[2]*v[1], u[2]*v[0]-u[0]*v[2], u[0]*v[1]-u[1]*v[0]];
  const dot = (u: number[], v: number[]) => u.reduce((sum, value, index) => sum + value * v[index], 0);
  const determinant = dot(a, cross(b, c));
  if (!Number.isFinite(determinant) || Math.abs(determinant) < 1e-12) hold('retained-reciprocal-cell-singular');
  if (reasons.length) return { status: 'withheld', reasons, stateIdentity: 'not matched', sourceEvidence: 'not-matched' };
  const factor = (context.reciprocalConvention === 'includes-2pi' ? 2 * Math.PI : 1) / determinant;
  const reciprocal = [cross(b, c).map(value => value * factor),
    cross(c, a).map(value => value * factor), cross(a, b).map(value => value * factor)];
  const matches = (view.entries as Record<string, any>[]).filter(entry => {
    if (entry.band !== context.bandIndex || !tuple(entry.k)) return false;
    const cartesian = [0, 1, 2].map(axis => reciprocal.reduce((sum, vector, index) => sum + entry.k[index] * vector[axis], 0));
    return cartesian.every((value, axis) => Math.abs(value - context.kCartesian[axis]) <= 1e-8);
  });
  if (matches.length !== 1) hold(matches.length ? 'projection-state-ambiguous' : 'projection-k-or-band-mismatch');
  const entry = matches.length === 1 ? matches[0] : undefined;
  if (entry && spinor && entry.degeneracyGroup) hold('projection-state-degenerate');
  // Compare reported values only. A tie can be real or a rounding artefact.
  // Either way, a lone band index cannot establish isolation at this k point.
  if (entry && spinor && !entry.degeneracyGroup && view.entries.some((other: Record<string, any>) =>
      other.band !== entry.band && other.energy === entry.energy && tuple(other.k) &&
      other.k.every((x: number, axis: number) => x === entry.k[axis])))
    hold('projection-energy-tie-unresolved');
  if (entry && !spinor && entry.spin !== context.spinState) hold('spin-channel-mismatch');
  if (v1SourceHashUnavailable && entry) hold('v1-projection-source-hash-unavailable');
  if (reasons.length || !entry) return { status: 'withheld', reasons,
    ...(entry && v1SourceHashUnavailable ? { selected: { bandIndex: entry.band, kFractional: [...entry.k],
      energy: entry.energy, energyUnit: 'eV' as const, spin: entry.spin } } : {}),
    stateIdentity: 'not matched', sourceEvidence: spinor ? 'not-matched' : 'v1-note-only-hash-unavailable' };
  return { status: 'matched', reasons: [], selected: { bandIndex: entry.band, kFractional: [...entry.k],
    energy: entry.energy, energyUnit: 'eV', ...(spinor ? {} : { spin: entry.spin }) },
    stateIdentity: 'user state ID retained; band, k and convention compared to the supplied projection',
    sourceEvidence: 'matched-v2-hash-and-source-id' };
}

/** Compare user-supplied Cartesian band derivatives, velocities and six symmetric energy samples. */
export function inspectElectronMotionClaimMetadata(input: unknown): ElectronMotionClaimReport {
  inspectJson(input, { maxBytes: 65536, maxDepth: 12, maxNodes: 5000 });
  const reasons: string[] = [];
  const hold = (reason: string) => { if (!reasons.includes(reason)) reasons.push(reason); };
  const empty = (context: unknown = null): ElectronMotionClaimReport => ({
    schema: 'electron-motion-claim-check@1', status: 'withheld', reasons: [...reasons], context,
    tolerance: TOLERANCE, declaration: 'user-declared', independentVerification: false,
    scope: 'Metadata and arithmetic check only. No electronic solver, interpolation, Fermi surface, transport result or true dynamics.'
  });
  if (!exact(input, 'axes,context,finiteDifferences,gradient,schema,velocity') || input.schema !== 'electron-motion-claim@1') {
    hold('missing-or-unknown-claim-schema');
    return empty();
  }
  const context = input.context;
  if (!exact(context, 'bandIndex,continuityEvidence,crystalId,crystalSHA256,degeneracyState,energyZero,frameKind,kCartesian,pathOnly,reciprocalConvention,reciprocalUnit,referenceFrameId,sourceEvidenceNote,sourceId,sourceSHA256,spinConvention,spinState,stateContinuity,stateId')) {
    hold('missing-or-unknown-state-context');
    return empty(context);
  }
  if (!label(context.crystalId, 160) || typeof context.crystalSHA256 !== 'string' || !/^[a-f0-9]{64}$/.test(context.crystalSHA256) ||
      !label(context.sourceId, 160) || typeof context.sourceSHA256 !== 'string' || !/^[a-f0-9]{64}$/.test(context.sourceSHA256) || !label(context.sourceEvidenceNote) ||
      !label(context.referenceFrameId, 160) || context.frameKind !== 'crystal-cartesian' ||
      !tuple(context.kCartesian) || context.reciprocalUnit !== 'angstrom^-1' ||
      !['includes-2pi', 'excludes-2pi'].includes(context.reciprocalConvention) ||
      !label(context.energyZero) || !label(context.stateId, 160) ||
      !Number.isSafeInteger(context.bandIndex) || context.bandIndex < 1 || typeof context.pathOnly !== 'boolean' ||
      !label(context.continuityEvidence)) {
    hold('malformed-or-incomplete-state-descriptor');
    return empty(context);
  }
  const spinPairs: Record<string, string[]> = {
    spinless: ['spinless'], collinear: ['up', 'down'], 'total-spinor': ['total-spinor-no-axis']
  };
  const spinStates = typeof context.spinConvention === 'string' && Object.hasOwn(spinPairs, context.spinConvention)
    ? spinPairs[context.spinConvention] : undefined;
  if (!spinStates?.includes(context.spinState)) hold('unknown-or-inconsistent-spin-convention');
  if (context.pathOnly) hold('path-only-data-insufficient');
  if (context.degeneracyState !== 'nondegenerate') hold('degenerate-or-unknown-state');
  if (context.stateContinuity !== 'isolated-away-from-crossings') hold('crossing-or-ambiguous-state-continuity');

  const contextMatches = (value: unknown) => canonical(value) === canonical(context);
  if (!exact(input.gradient, 'components,context,sourceId,unit') || !tuple(input.gradient.components) ||
      input.gradient.unit !== 'eV*angstrom' || input.gradient.sourceId !== context.sourceId || !contextMatches(input.gradient.context))
    hold('gradient-source-frame-state-unit-or-context-mismatch');
  if (!exact(input.velocity, 'components,context,sourceId,unit') || !tuple(input.velocity.components) ||
      input.velocity.unit !== 'm/s' || input.velocity.sourceId !== context.sourceId || !contextMatches(input.velocity.context))
    hold('velocity-source-frame-state-unit-or-context-mismatch');

  if (!Array.isArray(input.axes) || input.axes.length !== 3) hold('three-orthogonal-reciprocal-axes-required');
  if (!Array.isArray(input.finiteDifferences) || input.finiteDifferences.length !== 6) hold('six-plus-minus-energy-samples-required');
  if (reasons.length) return empty(context);

  const axes = input.axes as Record<string, any>[];
  const axisIds = new Set<string>();
  for (const axis of axes) {
    if (!exact(axis, 'axisId,step,stepUnit,vector') || !label(axis.axisId, 64) || axisIds.has(axis.axisId) ||
        !tuple(axis.vector) || !Number.isFinite(axis.step) || axis.step < TOLERANCE.minimumStepAngstromInverse ||
        axis.step > TOLERANCE.maximumStepAngstromInverse || axis.stepUnit !== 'angstrom^-1') {
      hold('malformed-or-duplicate-axis-or-step');
      continue;
    }
    axisIds.add(axis.axisId);
    const norm = Math.hypot(...axis.vector);
    if (Math.abs(norm - 1) > TOLERANCE.axisNormAbsolute) hold('reciprocal-axis-not-normalized');
  }
  if (axisIds.size !== 3) hold('unique-axis-identities-required');
  for (let i = 0; i < axes.length; i++) for (let j = i + 1; j < axes.length; j++) {
    if (!tuple(axes[i]?.vector) || !tuple(axes[j]?.vector)) continue;
    const dot = axes[i].vector.reduce((sum: number, value: number, index: number) => sum + value * axes[j].vector[index], 0);
    if (Math.abs(dot) > TOLERANCE.axisOrthogonalityAbsolute) hold('reciprocal-axes-not-orthogonal');
  }

  const samples = input.finiteDifferences as Record<string, any>[];
  const identities = new Set<string>();
  const byAxis = new Map<string, Map<string, Record<string, any>>>();
  for (const sample of samples) {
    if (!exact(sample, 'axisId,context,energy,energyUnit,kCartesian,side,sourceId') ||
        !contextMatches(sample.context) || sample.sourceId !== context.sourceId ||
        !label(sample.axisId, 64) || !['plus', 'minus'].includes(sample.side) ||
        !Number.isFinite(sample.energy) || sample.energyUnit !== 'eV' || !tuple(sample.kCartesian)) {
      hold('malformed-or-mismatched-energy-sample');
      continue;
    }
    const key = sample.axisId + ':' + sample.side;
    if (identities.has(key)) { hold('duplicate-plus-minus-sample'); continue; }
    identities.add(key);
    const axis = axes.find(row => row.axisId === sample.axisId);
    if (!axis) { hold('energy-sample-axis-unknown'); continue; }
    const sign = sample.side === 'plus' ? 1 : -1;
    const expectedK = context.kCartesian.map((value: number, index: number) => value + sign * axis.step * axis.vector[index]);
    if (sample.kCartesian.some((value: number, index: number) =>
      Math.abs(value - expectedK[index]) > TOLERANCE.reciprocalPointAbsoluteAngstromInverse))
      hold('energy-sample-direction-or-sign-mismatch');
    const pair = byAxis.get(sample.axisId) ?? new Map<string, Record<string, any>>();
    pair.set(sample.side, sample); byAxis.set(sample.axisId, pair);
  }
  if (identities.size !== 6 || axes.some(axis => !byAxis.get(axis.axisId)?.has('plus') || !byAxis.get(axis.axisId)?.has('minus')))
    hold('incomplete-plus-minus-axis-pairs');
  if (reasons.length) return empty(context);

  const gradient = input.gradient.components as number[];
  const velocity = input.velocity.components as number[];
  const finiteDifferenceGradient = [0, 0, 0];
  for (const axis of axes) {
    const pair = byAxis.get(axis.axisId)!;
    const slope = (pair.get('plus')!.energy - pair.get('minus')!.energy) / (2 * axis.step);
    for (let index = 0; index < 3; index++) finiteDifferenceGradient[index] += slope * axis.vector[index];
  }
  const gradientResidual = finiteDifferenceGradient.map((value, index) => value - gradient[index]);
  if (gradientResidual.some(value => Math.abs(value) > TOLERANCE.gradientAbsoluteEVAngstrom))
    hold('finite-difference-gradient-mismatch');
  const twoPiScale = context.reciprocalConvention === 'includes-2pi' ? 1 : 1 / TWO_PI;
  const velocityScale = ANGSTROM_M / HBAR_EV_S * twoPiScale;
  const velocityFromGradient = gradient.map(value => value * velocityScale);
  const velocityFromFiniteDifferences = finiteDifferenceGradient.map(value => value * velocityScale);
  const velocityResidual = velocityFromGradient.map((value, index) => velocity[index] - value);
  if (velocityResidual.some(value => Math.abs(value) > TOLERANCE.velocityAbsoluteMetersPerSecond))
    hold('declared-velocity-sign-or-scale-mismatch');
  if (reasons.length) return empty(context);
  return {
    schema: 'electron-motion-claim-check@1', status: 'arithmetic-consistent', reasons: [], context,
    declaredGradientEVAngstrom: [...gradient], finiteDifferenceGradientEVAngstrom: finiteDifferenceGradient,
    gradientResidualEVAngstrom: gradientResidual, velocityFromGradientMetersPerSecond: velocityFromGradient,
    velocityFromFiniteDifferencesMetersPerSecond: velocityFromFiniteDifferences,
    declaredVelocityMetersPerSecond: [...velocity], velocityResidualMetersPerSecond: velocityResidual,
    tolerance: TOLERANCE, declaration: 'user-declared', independentVerification: false,
    scope: 'Arithmetic cross-check of user-supplied gradient, velocity and symmetric energy samples only. No electronic solver, interpolation, Fermi surface, transport result, rights check, independent physical verification or true dynamics.'
  };
}
