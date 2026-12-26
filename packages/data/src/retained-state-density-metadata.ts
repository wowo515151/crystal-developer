import { inspectJson } from '../../contracts/src/json.ts';
import { sha256Text } from '../../chains/src/sha256.ts';

const MAX_VOXELS = 262144;
const MAX_DIMENSION = 64;
const INTEGRAL_TOLERANCE = 1e-6;
const CELL_TOLERANCE_ANGSTROM = 1e-8;
const fail = (code: string): never => { throw Object.assign(Error('Retained state-density inspection unavailable'), { code }); };
const exact = (value: unknown, fields: string): value is Record<string, any> => !!value && typeof value === 'object' &&
  !Array.isArray(value) && Object.keys(value).sort().join(',') === fields;
const tuple = (value: unknown): value is number[] => Array.isArray(value) && value.length === 3 &&
  value.every(item => typeof item === 'number' && Number.isFinite(item));
const label = (value: unknown, max = 256): value is string => typeof value === 'string' && value.length > 0 &&
  value.length <= max && value === value.trim() && !/[\x00-\x1f\x7f]/.test(value);
const digest = (value: unknown): value is string => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
function canonical(value: unknown): string {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (value && typeof value === 'object') {
    const row = value as Record<string, unknown>;
    return '{' + Object.keys(row).sort().map(key => JSON.stringify(key) + ':' + canonical(row[key])).join(',') + '}';
  }
  return JSON.stringify(value) as string;
}
function determinant(rows: number[][]): number {
  const [a,b,c] = rows;
  return a[0]*(b[1]*c[2]-b[2]*c[1]) - a[1]*(b[0]*c[2]-b[2]*c[0]) + a[2]*(b[0]*c[1]-b[1]*c[0]);
}
function sameTuple(a: unknown, b: unknown): a is number[] {
  return tuple(a) && Array.isArray(b) && b.length === 3 && b.every((x, i) => typeof x === 'number' && Math.abs(a[i]-x) <= CELL_TOLERANCE_ANGSTROM);
}
function samePack(a: unknown, b: unknown): boolean {
  try { return canonical(a) === canonical(b); } catch { return false; }
}

export type RetainedStateDensityRequest = {
  readonly sampleIndices: readonly number[];
  readonly plane: { readonly axis: 0 | 1 | 2; readonly index: number };
};

/** Produce the stable digest for a user-supplied volumetric product. The claimed digest field is excluded. */
export async function computeRetainedStateDensityProductSHA256(product: unknown): Promise<string> {
  inspectJson(product, { maxBytes: 4 * 1024 * 1024, maxDepth: 8, maxNodes: 300000, maxArrayLength: MAX_VOXELS });
  if (!product || typeof product !== 'object' || Array.isArray(product)) fail('VALIDATION_FAILED');
  const { productSHA256: _ignored, ...payload } = product as Record<string, unknown>;
  return sha256Text(canonical(payload));
}

/** A reported tie cannot establish an isolated state, even without an explicit group. */
export function hasIsolatedDensityRow(entries: unknown, k: unknown, band: unknown, energy: unknown): boolean {
  if (!Array.isArray(entries) || !tuple(k) || !Number.isSafeInteger(band) || !Number.isFinite(energy)) return false;
  const atPoint = entries.filter(row => tuple(row?.k) && row.k.every((x: number, i: number) => x === k[i]));
  const matching = atPoint.filter(row => row.band === band);
  return matching.length === 1 && matching[0].energy === energy && !matching[0].degeneracyGroup &&
    !atPoint.some(row => row.band !== band && row.energy === energy);
}

/** Inspect one user-declared isolated spinor probability grid against a freshly checked v2 band report. */
export async function inspectRetainedStateDensityMetadata(input: unknown, signal?: AbortSignal) {
  if (signal?.aborted) fail('CANCELLED');
  inspectJson(input, { maxBytes: 4 * 1024 * 1024, maxDepth: 12, maxNodes: 320000, maxArrayLength: MAX_VOXELS });
  if (!exact(input, 'product,projectionReport,request,selection')) fail('VALIDATION_FAILED');
  const snapshot = JSON.parse(JSON.stringify(input)) as Record<string, any>;
  const { product, projectionReport, selection, request } = snapshot;
  const withheld = (reasons: string[]) => ({ schema: 'retained-state-density-check@1', status: 'withheld' as const,
    reasons: [...new Set(reasons)], declaration: 'user-declared' as const, independentVerification: false as const,
    physicalQualification: false as const, modelAdmissionCount: 0 as const,
    scope: 'Supplied scalar probability-density grid arithmetic and indexing only; no orbital or solver execution, phase/current, dynamics, transport, or physical qualification.' });
  const reasons: string[] = [];
  if (!selection || typeof selection !== 'object' || Array.isArray(selection) ||
      !exact(selection, 'pack,structure,structureSHA256') || !selection.structure || typeof selection.structure !== 'object' ||
      Array.isArray(selection.structure) || typeof selection.structure.id !== 'string' || !digest(selection.structureSHA256) ||
      !Array.isArray(selection.structure.periodic) || selection.structure.periodic.length !== 3 || !selection.structure.periodic.every((x: unknown) => x === true) ||
      !Array.isArray(selection.structure.lattice?.vectors) || selection.structure.lattice.vectors.length !== 3 ||
      !selection.structure.lattice.vectors.every(tuple) || !selection.pack || typeof selection.pack !== 'object' || Array.isArray(selection.pack))
    return withheld(['retained-selection-unavailable']);
  if (!exact(projectionReport, 'basis,binding,convention,energyUnit,energyZero,entries,groups,modelAdmissionCount,pack,schema,scope,sourceEvidence,spinRepresentation,status,structureId,structureSHA256,wavevectorConvention'))
    return withheld(['inspected-v2-projection-unavailable']);
  if (projectionReport.schema !== 'declared-projected-bands@2' || projectionReport.status !== 'supplied-unverified' ||
      projectionReport.structureId !== selection.structure.id || projectionReport.structureSHA256 !== selection.structureSHA256 ||
      !samePack(projectionReport.pack, selection.pack) || projectionReport.basis?.decision !== 'complete-unverified' ||
      projectionReport.spinRepresentation !== 'total-spinor-no-axis' || projectionReport.energyUnit !== 'eV' ||
      projectionReport.wavevectorConvention !== 'fractional-reciprocal-3d' || !Array.isArray(projectionReport.entries))
    reasons.push('selected-v2-projection-does-not-match-retained-cell');
  if (!exact(product, 'frame,grid,pack,productSHA256,schema,semantics,state,structureId,structureSHA256'))
    return withheld([...reasons, 'density-product-fields-invalid']);
  if (product.schema !== 'declared-real-space-state-density@1' || product.semantics !== 'single-isolated-spinor-state-probability-density')
    reasons.push('unknown-or-unsupported-density-semantics');
  if (product.structureId !== selection.structure.id || product.structureSHA256 !== selection.structureSHA256 || !samePack(product.pack, selection.pack))
    reasons.push('density-product-retained-selection-mismatch');
  const frame = product.frame;
  if (!exact(frame, 'coordinateUnit,id,latticeVectorsAngstrom,originAngstrom') || frame.coordinateUnit !== 'angstrom' ||
      frame.id !== `${selection.structure.id}:crystal-cartesian` || !tuple(frame.originAngstrom) ||
      !Array.isArray(frame.latticeVectorsAngstrom) || frame.latticeVectorsAngstrom.length !== 3 ||
      !frame.latticeVectorsAngstrom.every(tuple)) reasons.push('density-frame-or-lattice-invalid');
  else if (frame.latticeVectorsAngstrom.some((row: number[], i: number) => !sameTuple(row, selection.structure.lattice.vectors[i])))
    reasons.push('density-lattice-does-not-match-retained-structure');
  const state = product.state;
  if (!exact(state, 'bandIndex,calculationId,degeneracyState,electronicSourceSHA256,energyEV,energyUnit,energyZero,kFractional,multiplicity,reciprocalConvention,spinRepresentation,stateKind') ||
      !label(state.calculationId, 160) || !digest(state.electronicSourceSHA256) || !tuple(state.kFractional) ||
      !Number.isSafeInteger(state.bandIndex) || state.bandIndex < 1 || !Number.isFinite(state.energyEV) ||
      state.energyUnit !== 'eV' || !label(state.energyZero) || state.spinRepresentation !== 'total-spinor-no-axis' ||
      state.multiplicity !== 1 || state.degeneracyState !== 'nondegenerate' ||
      state.stateKind !== 'isolated-single-state' || state.reciprocalConvention !== 'includes-2pi')
    reasons.push('density-state-must-be-one-isolated-total-spinor-band');
  if (exact(state, 'bandIndex,calculationId,degeneracyState,electronicSourceSHA256,energyEV,energyUnit,energyZero,kFractional,multiplicity,reciprocalConvention,spinRepresentation,stateKind')) {
    if (projectionReport.sourceEvidence?.calculationId !== state.calculationId ||
        projectionReport.sourceEvidence?.fileSHA256 !== state.electronicSourceSHA256 || projectionReport.energyZero !== state.energyZero)
      reasons.push('density-electronic-source-or-energy-zero-mismatch');
    if (!hasIsolatedDensityRow(projectionReport.entries, state.kFractional, state.bandIndex, state.energyEV))
      reasons.push('density-state-row-missing-ambiguous-or-degenerate');
  }
  const grid = product.grid;
  if (!exact(grid, 'dimensions,order,pointSampling,unit,values') || !Array.isArray(grid.dimensions) || grid.dimensions.length !== 3 ||
      !grid.dimensions.every((n: unknown) => Number.isSafeInteger(n) && (n as number) >= 2 && (n as number) <= MAX_DIMENSION) ||
      grid.order !== 'x-fastest-periodic-half-open@1' || grid.pointSampling !== 'cell-centered' || grid.unit !== 'angstrom^-3' ||
      !Array.isArray(grid.values)) reasons.push('density-grid-descriptor-invalid');
  let dims: number[] = [], count = 0;
  if (Array.isArray(grid?.dimensions) && grid.dimensions.length === 3 && grid.dimensions.every((n: unknown) => Number.isSafeInteger(n) && (n as number) >= 2 && (n as number) <= MAX_DIMENSION)) {
    dims = grid.dimensions;
    count = dims[0] * dims[1] * dims[2];
    if (count > MAX_VOXELS || grid.values?.length !== count) reasons.push('density-grid-shape-or-product-count-mismatch');
    if (Array.isArray(grid.values) && grid.values.length === count && !grid.values.every((value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0))
      reasons.push('density-values-must-be-finite-nonnegative-scalars');
  }
  if (frame && Array.isArray(frame.latticeVectorsAngstrom) && frame.latticeVectorsAngstrom.length === 3 && frame.latticeVectorsAngstrom.every(tuple)) {
    const volume = Math.abs(determinant(frame.latticeVectorsAngstrom));
    if (!Number.isFinite(volume) || volume < 1e-10) reasons.push('real-periodic-cell-is-degenerate');
    else if (count && Array.isArray(grid?.values) && grid.values.length === count && grid.values.every((value: unknown) => typeof value === 'number' && Number.isFinite(value) && value >= 0)) {
      const integral = grid.values.reduce((sum: number, value: number) => sum + value, 0) * volume / count;
      if (!Number.isFinite(integral) || Math.abs(integral - 1) > INTEGRAL_TOLERANCE) reasons.push('declared-grid-not-normalized-to-single-state-probability');
    }
  }
  if (!digest(product.productSHA256) || product.productSHA256 === state?.electronicSourceSHA256) reasons.push('distinct-volumetric-product-digest-required');
  else {
    const { productSHA256, ...payload } = product;
    if (await sha256Text(canonical(payload)) !== productSHA256) reasons.push('volumetric-product-digest-mismatch');
  }
  if (!exact(request, 'plane,sampleIndices') || !Array.isArray(request.sampleIndices) || request.sampleIndices.length > 128 ||
      request.sampleIndices.some((index: unknown) => !Number.isSafeInteger(index) || (index as number) < 0 || (index as number) >= count) ||
      new Set(request.sampleIndices).size !== request.sampleIndices.length || !exact(request.plane, 'axis,index') ||
      ![0,1,2].includes(request.plane.axis) || !Number.isSafeInteger(request.plane.index) ||
      request.plane.index < 0 || request.plane.index >= (dims[request.plane.axis] ?? 0))
    reasons.push('requested-grid-sample-or-plane-index-invalid');
  if (signal?.aborted) fail('CANCELLED');
  if (reasons.length) return withheld(reasons);
  const axes = frame.latticeVectorsAngstrom as number[][];
  const origin = frame.originAngstrom as number[];
  const density = grid.values as number[];
  const point = (i: number, j: number, k: number) => {
    const index = i + dims[0] * (j + dims[1] * k);
    const fractional = [(i + 0.5) / dims[0], (j + 0.5) / dims[1], (k + 0.5) / dims[2]];
    const cartesian = [0,1,2].map(axis => origin[axis] + fractional.reduce((sum, fraction, row) => sum + fraction * axes[row][axis], 0));
    return { flatIndex: index, fractional, cartesianAngstrom: cartesian, densityAngstromMinus3: density[index] };
  };
  const requestedSamples = request.sampleIndices.map((index: number) => {
    const i = index % dims[0], j = Math.floor(index / dims[0]) % dims[1], k = Math.floor(index / (dims[0] * dims[1]));
    return point(i,j,k);
  });
  const axis = request.plane.axis as number;
  const remainder = [0,1,2].filter(value => value !== axis);
  const planeSamples = [];
  for (let v = 0; v < dims[remainder[1]]; v++) for (let u = 0; u < dims[remainder[0]]; u++) {
    const coords = [0,0,0]; coords[axis] = request.plane.index; coords[remainder[0]] = u; coords[remainder[1]] = v;
    planeSamples.push({ ...point(coords[0],coords[1],coords[2]), localIndices: [u,v] });
  }
  const volume = Math.abs(determinant(axes));
  const integral = density.reduce((sum,value) => sum + value, 0) * volume / count;
  return { schema: 'retained-state-density-check@1', status: 'normalization-consistent-unverified' as const,
    reasons: [] as string[], declaration: 'user-declared' as const, independentVerification: false as const,
    physicalQualification: false as const, structureId: selection.structure.id, structureSHA256: selection.structureSHA256,
    pack: selection.pack, frame: { id: frame.id, originAngstrom: [...origin], latticeVectorsAngstrom: axes.map(row => [...row]) },
    state: { calculationId: state.calculationId, electronicSourceSHA256: state.electronicSourceSHA256,
      volumetricProductSHA256: product.productSHA256, kFractional: [...state.kFractional], bandIndex: state.bandIndex,
      energyEV: state.energyEV, energyZero: state.energyZero, spinRepresentation: state.spinRepresentation,
      multiplicity: 1, reciprocalConvention: state.reciprocalConvention },
    grid: { dimensions: [...dims], order: grid.order, pointSampling: grid.pointSampling, unit: grid.unit,
      voxelVolumeAngstrom3: volume / count, integral, normalizationResidual: integral - 1,
      normalizationToleranceAbsolute: INTEGRAL_TOLERANCE, latticeToleranceAbsoluteAngstrom: CELL_TOLERANCE_ANGSTROM,
      sampleCount: count }, requestedSamples, plane: { axis, fixedIndex: request.plane.index, remainingAxes: remainder,
      indexOrder: 'ascending-x-fastest-flat-index', samples: planeSamples },
    modelAdmissionCount: 0 as const, scope: 'User-declared normalized scalar probability density and deterministic indexing only. No solver, wavefunction phase/current, physical qualification, Fermi surface, motion, transport, or material admission.' };
}
