import { inspectJson } from '../../contracts/src/json.ts';

export interface TransportGridDeclaration {
  readonly structureId: string;
  readonly referenceId: string;
  readonly siteMappingId: string;
  readonly calculationMethodId: string;
  readonly spinCount: number;
  readonly carrierType: 'n-type' | 'p-type' | 'intrinsic';
  readonly carrierCondition: {
    readonly kind: 'carrier-density' | 'chemical-potential';
    readonly value: number;
    readonly unit: 'cm^-3' | 'eV';
  };
  readonly tensorFrame: 'crystal-cartesian' | 'laboratory-cartesian';
  readonly volume: { readonly value: number; readonly unit: 'angstrom^3' };
  readonly temperatureK: number;
  readonly timeConvention: 'constant-relaxation-time';
  readonly units: {
    readonly seebeck: 'V/K' | 'µV/K';
    readonly conductivity: {
      readonly basis: 'source-conductivity' | 'conductivity-over-tau';
      readonly unit: 'S/m' | 'S/(m*s)';
      readonly relaxationTime: 'included' | 'factored-out';
    };
  };
  readonly grid: {
    readonly kind: 'periodic-3d-mesh';
    readonly shape: readonly [number, number, number];
    readonly points: readonly { readonly fractionalReciprocal: readonly [number, number, number]; readonly weight: number }[];
  };
}

export interface PeriodicWeightedMeshDeclaration {
  readonly kind: 'periodic-3d-mesh';
  readonly shape: readonly [number, number, number];
  readonly points: readonly { readonly fractionalReciprocal: readonly [number, number, number]; readonly weight: number }[];
}

export interface TransportGridMetadataComparison {
  readonly structureId: string;
  readonly coarseGrid: readonly number[];
  readonly denseGrid: readonly number[];
  readonly status: 'metadata-comparable' | 'incomparable';
  readonly reasons: readonly string[];
  readonly convergenceEvaluated: false;
  readonly propertiesReservedForSeparateReview: readonly ['Seebeck', 'conductivity-over-relaxation-time'];
}

export interface TransportGridMetadataReport {
  readonly status: 'metadata-comparable' | 'incomparable' | 'insufficient-grid-declarations';
  readonly comparisons: readonly TransportGridMetadataComparison[];
  readonly missingInputs: readonly string[];
  readonly convergenceEvaluated: false;
  readonly scope: string;
}

export class TransportGridMetadataError extends Error {
  readonly code = 'VALIDATION_FAILED';
  constructor(message: string) { super(message); this.name = 'TransportGridMetadataError'; }
}

const fail = (message: string): never => { throw new TransportGridMetadataError(message); };
const normalizedCoordinate = (value: number) => Number((Object.is(value, -0) ? 0 : value).toFixed(12));
function exact(value: unknown, keys: readonly string[], label: string): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).sort().join(',') !== [...keys].sort().join(',')) fail(`Invalid ${label} fields.`);
}
function label(value: unknown, name: string): asserts value is string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@/-]{0,159}$/.test(value) || value === 'unknown')
    fail(`Invalid ${name}.`);
}
function finitePositive(value: unknown, name: string): asserts value is number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) fail(`Invalid ${name}.`);
}

/** Shared declaration check for a complete weighted periodic bulk mesh; it does not inspect band values. */
export function inspectPeriodicWeightedMesh(value: unknown): PeriodicWeightedMeshDeclaration {
  exact(value, ['kind','shape','points'], 'grid');
  if (value.kind !== 'periodic-3d-mesh') fail('Only periodic three-dimensional mesh declarations are supported.');
  if (!Array.isArray(value.shape) || value.shape.length !== 3 ||
      value.shape.some(axis => !Number.isSafeInteger(axis) || axis < 2)) fail('Degenerate or invalid three-dimensional grid.');
  const shape = value.shape as number[];
  const expectedPoints = shape.reduce((product, axis) => product * axis, 1);
  if (!Number.isSafeInteger(expectedPoints) || expectedPoints > 10000 || !Array.isArray(value.points) ||
      value.points.length !== expectedPoints) fail('Grid point count does not match its positive three-dimensional shape.');
  let weightSum = 0;
  const points = new Set<string>();
  const axes = [new Set<number>(), new Set<number>(), new Set<number>()];
  for (const entry of value.points) {
    exact(entry, ['fractionalReciprocal','weight'], 'weighted grid point');
    if (!Array.isArray(entry.fractionalReciprocal) || entry.fractionalReciprocal.length !== 3 ||
        entry.fractionalReciprocal.some(axis => typeof axis !== 'number' || !Number.isFinite(axis) || axis < -0.5 || axis >= 0.5))
      fail('Invalid fractional reciprocal grid point.');
    finitePositive(entry.weight, 'quadrature weight');
    const key = entry.fractionalReciprocal.map(normalizedCoordinate).join(',');
    if (points.has(key)) fail('Duplicate fractional reciprocal grid point.');
    points.add(key);
    entry.fractionalReciprocal.forEach((axis, index) => axes[index].add(normalizedCoordinate(axis)));
    weightSum += entry.weight;
  }
  for (let index = 0; index < 3; index++) {
    const values = [...axes[index]].map(axis => axis < 0 ? axis + 1 : axis).sort((a, b) => a - b);
    if (values.length !== shape[index]) fail('Grid points do not form the declared Cartesian product.');
    const spacing = 1 / shape[index];
    const gaps = values.map((axis, pointIndex) => pointIndex + 1 < values.length
      ? values[pointIndex + 1] - axis : values[0] + 1 - axis);
    if (gaps.some(gap => Math.abs(gap - spacing) > 1e-8)) fail('Grid axis does not have regular periodic spacing.');
  }
  if (points.size !== expectedPoints) fail('Grid points do not form the declared Cartesian product.');
  if (!Number.isFinite(weightSum) || Math.abs(weightSum - 1) > 1e-10) fail('Quadrature weights must be normalized to one.');
  return value as unknown as PeriodicWeightedMeshDeclaration;
}

function readDeclaration(value: unknown): TransportGridDeclaration {
  exact(value, ['structureId','referenceId','siteMappingId','calculationMethodId','spinCount','carrierType',
    'carrierCondition','tensorFrame','volume','temperatureK','timeConvention','units','grid'], 'transport declaration');
  label(value.structureId, 'structure ID');
  label(value.referenceId, 'reference ID');
  label(value.siteMappingId, 'site mapping ID');
  label(value.calculationMethodId, 'calculation method ID');
  const {structureId,referenceId,siteMappingId,calculationMethodId,grid,...conditions} = value;
  inspectTransportConditions(conditions);
  inspectPeriodicWeightedMesh(grid);
  return value as unknown as TransportGridDeclaration;
}

export function inspectTransportConditions(value: unknown): void {
  exact(value, ['spinCount','carrierType','carrierCondition','tensorFrame','volume','temperatureK',
    'timeConvention','units'], 'transport conditions');
  if (!Number.isSafeInteger(value.spinCount) || (value.spinCount as number) < 1 || (value.spinCount as number) > 8)
    fail('Invalid spin count.');
  if (!['n-type','p-type','intrinsic'].includes(value.carrierType as string)) fail('Unknown carrier type.');
  const carrierCondition = value.carrierCondition;
  exact(carrierCondition, ['kind','value','unit'], 'carrier condition');
  if (!['carrier-density','chemical-potential'].includes(carrierCondition.kind as string) ||
      typeof carrierCondition.value !== 'number' || !Number.isFinite(carrierCondition.value))
    fail('Invalid carrier condition.');
  if ((carrierCondition.kind === 'carrier-density' &&
      (carrierCondition.value <= 0 || carrierCondition.unit !== 'cm^-3')) ||
      (carrierCondition.kind === 'chemical-potential' && carrierCondition.unit !== 'eV'))
    fail('Carrier condition value and unit disagree.');
  if (!['crystal-cartesian','laboratory-cartesian'].includes(value.tensorFrame as string)) fail('Unknown tensor frame.');
  const volume = value.volume;
  exact(volume, ['value','unit'], 'volume');
  finitePositive(volume.value, 'volume');
  if (volume.unit !== 'angstrom^3') fail('Unsupported volume unit.');
  finitePositive(value.temperatureK, 'temperature');
  if (value.timeConvention !== 'constant-relaxation-time') fail('Unsupported time convention.');
  const units = value.units;
  exact(units, ['seebeck','conductivity'], 'transport units');
  if (!['V/K','µV/K'].includes(units.seebeck as string)) fail('Unsupported Seebeck unit.');
  const conductivity = units.conductivity;
  exact(conductivity, ['basis','unit','relaxationTime'], 'conductivity declaration');
  if ((conductivity.basis === 'source-conductivity' &&
      (conductivity.unit !== 'S/m' || conductivity.relaxationTime !== 'included')) ||
      (conductivity.basis === 'conductivity-over-tau' &&
      (conductivity.unit !== 'S/(m*s)' || conductivity.relaxationTime !== 'factored-out')) ||
      !['source-conductivity','conductivity-over-tau'].includes(conductivity.basis as string))
    fail('Conductivity basis and unit must agree explicitly.');
}

function pairReasons(coarse: TransportGridDeclaration, dense: TransportGridDeclaration): string[] {
  const reasons: string[] = [];
  for (const key of ['referenceId','siteMappingId','calculationMethodId','spinCount','carrierType','tensorFrame',
    'temperatureK','timeConvention'] as const) {
    if (coarse[key] !== dense[key]) reasons.push(`${key} differs.`);
  }
  if (coarse.carrierCondition.kind !== dense.carrierCondition.kind ||
      coarse.carrierCondition.value !== dense.carrierCondition.value ||
      coarse.carrierCondition.unit !== dense.carrierCondition.unit) reasons.push('Carrier condition differs.');
  if (coarse.volume.value !== dense.volume.value || coarse.volume.unit !== dense.volume.unit)
    reasons.push('Tensor volume or unit differs.');
  if (coarse.units.seebeck !== dense.units.seebeck ||
      coarse.units.conductivity.basis !== dense.units.conductivity.basis ||
      coarse.units.conductivity.unit !== dense.units.conductivity.unit ||
      coarse.units.conductivity.relaxationTime !== dense.units.conductivity.relaxationTime)
    reasons.push('Transport units or conductivity basis differs.');
  if (!dense.grid.shape.every((axis, index) => axis >= coarse.grid.shape[index]) ||
      dense.grid.shape.reduce((product, axis) => product * axis, 1) <=
        coarse.grid.shape.reduce((product, axis) => product * axis, 1)) reasons.push('Grid is not successively denser.');
  return reasons;
}

const missingInputs = Object.freeze([
  'at least two successively denser periodic three-dimensional mesh declarations per structure',
  'unique fractional reciprocal points and positive quadrature weights normalized to one',
  'matching reference ID and site mapping ID',
  'matching calculation method, spin count, carrier type and carrier condition',
  'matching tensor frame, volume and declared volume unit',
  'fixed temperature, constant-relaxation-time convention and declared transport units'
]);

/** Check only whether caller-bound mesh declarations can be compared as metadata. */
export function compareTransportGridDeclarations(input: unknown): TransportGridMetadataReport {
  inspectJson(input, { maxBytes: 2 * 1024 * 1024, maxDepth: 8, maxNodes: 150_000, maxArrayLength: 10_000, maxProperties: 24 });
  if (!Array.isArray(input) || input.length > 64) fail('Transport declarations must be a bounded array.');
  if (!input.length) return Object.freeze({ status: 'insufficient-grid-declarations', comparisons: Object.freeze([]),
    missingInputs, convergenceEvaluated: false,
    scope: 'Metadata only. Seebeck and conductivity divided by relaxation time require separate review. No solver, convergence, absolute conductivity, mobility, ZT or electron-motion inference is produced.' });
  const declarations = input.map(readDeclaration);
  const groups = new Map<string, TransportGridDeclaration[]>();
  for (const declaration of declarations) {
    const group = groups.get(declaration.structureId) ?? [];
    group.push(declaration);
    groups.set(declaration.structureId, group);
  }
  const comparisons: TransportGridMetadataComparison[] = [];
  const missingByStructure: string[] = [];
  for (const [structureId, series] of groups) {
    if (series.length < 2) missingByStructure.push(`${structureId}: a second successively denser grid declaration is required.`);
    for (let index = 1; index < series.length; index++) {
      const coarse = series[index - 1], dense = series[index];
      const reasons = pairReasons(coarse, dense);
      comparisons.push(Object.freeze({ structureId, coarseGrid: Object.freeze([...coarse.grid.shape]),
        denseGrid: Object.freeze([...dense.grid.shape]), status: reasons.length ? 'incomparable' : 'metadata-comparable',
        reasons: Object.freeze(reasons), convergenceEvaluated: false,
        propertiesReservedForSeparateReview: Object.freeze(['Seebeck','conductivity-over-relaxation-time'] as const) }));
    }
  }
  const status = comparisons.some(pair => pair.status === 'incomparable') ? 'incomparable' :
    missingByStructure.length || comparisons.length === 0 ? 'insufficient-grid-declarations' : 'metadata-comparable';
  return Object.freeze({ status, comparisons: Object.freeze(comparisons),
    missingInputs: Object.freeze([...missingByStructure, ...(comparisons.length ? [] : missingInputs)]),
    convergenceEvaluated: false,
    scope: 'Metadata only. Seebeck and conductivity divided by relaxation time require separate review. No solver, convergence, absolute conductivity, mobility, ZT or electron-motion inference is produced.' });
}
