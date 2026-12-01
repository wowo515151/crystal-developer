import type { Diagnostic, Lattice, Phase, Site, Specimen, Structure, Vec3 } from '../../contracts/generated/dtos.js';
import { inspectJson } from '../../contracts/src/json.ts';

export interface StructureContracts {
  validateStructure(value: unknown): boolean;
  validatePhase(value: unknown): boolean;
  validateSpecimen(value: unknown): boolean;
}
/** Open JSON records use recursive interfaces instead of repeatedly expanding a mapped JsonValue union.
 * Specific DTO fields and bounded tuples retain their exact shape; runtime freeze still visits every child.
 */
export type ReadonlyJsonValue = null | boolean | number | string | ReadonlyJsonObject | ReadonlyJsonArray;
export interface ReadonlyJsonObject { readonly [key: string]: ReadonlyJsonValue }
export interface ReadonlyJsonArray extends ReadonlyArray<ReadonlyJsonValue> {}
export type Immutable<T> = T extends object ? string extends keyof T ? ReadonlyJsonObject : { readonly [K in keyof T]: Immutable<T[K]> } : T;
export interface StructureInspection {
  readonly structure: Immutable<Structure>;
  readonly volumeAngstrom3: number;
  readonly ordered: boolean;
  readonly diagnostics: readonly Immutable<Diagnostic>[];
}
export interface SupercellSiteImage {
  readonly siteId: string;
  readonly parentSiteId: string;
  readonly translation: Readonly<Vec3>;
}
export interface SupercellStep {
  readonly kind: 'diagonal-supercell';
  readonly parentStructureId: string;
  readonly structureId: string;
  readonly repeat: Readonly<Vec3>;
  readonly parentSymmetry: Immutable<Structure['symmetry']>;
  readonly siteImages: readonly SupercellSiteImage[];
}
/** Behavioral wrapper: the strict Structure DTO has no transformation-history field. */
export interface DerivedStructure {
  readonly structure: Immutable<Structure>;
  readonly history: readonly SupercellStep[];
  readonly diagnostics: readonly Immutable<Diagnostic>[];
  readonly geometryStatus: 'generated-unrelaxed';
}

export const structureProfile = Object.freeze({
  maxSites: 10000, maxCopies: 512, maxRepeat: 32, maxHistory: 32, maxLineageImages: 50000,
  maxWireBytes: 16 * 1024 * 1024, maxWireNodes: 500000, maxRecords: 256,
  minRowLengthAngstrom: 1e-6, maxRowLengthAngstrom: 1e6,
  minVolumeAngstrom3: 1e-12, minNormalizedVolume: 1e-10,
  maxFractionalMagnitude: 1e6, maxCartesianMagnitudeAngstrom: 1e9, occupancySumTolerance: 1e-12,
});
export const structureMethods = Object.freeze({
  volumeAndInverse: 'https://it.iucr.org/Cb/ch1o1v0001/sec1o1o1/',
  basisChange: 'https://single-crystal.ornl.gov/more/basis/index.html',
  independentCellExample: 'https://gemmi.readthedocs.io/en/stable/cell.html',
});

export class StructureError extends Error {
  readonly code: 'VALIDATION_FAILED' | 'RESOURCE_LIMIT' | 'UNSUPPORTED';
  readonly diagnostics: readonly Immutable<Diagnostic>[];
  constructor(code: StructureError['code'], message: string, path = '') {
    super(message); this.name = 'StructureError'; this.code = code;
    this.diagnostics = freeze<Diagnostic[]>([{ code, severity: 'error', message, path, evidenceIds: [] }]);
  }
}
function fail(message: string, path = '', code: StructureError['code'] = 'VALIDATION_FAILED'): never { throw new StructureError(code, message, path); }
function freeze<T>(value: T): T {
  const pending: unknown[] = [value];
  while (pending.length) {
    const next = pending.pop();
    if (next && typeof next === 'object' && !Object.isFrozen(next)) { pending.push(...Object.values(next)); Object.freeze(next); }
  }
  return value;
}
function wire(value: unknown): void {
  inspectJson(value, { maxBytes: structureProfile.maxWireBytes, maxDepth: 64, maxNodes: structureProfile.maxWireNodes, maxArrayLength: structureProfile.maxSites });
}
function copy<T>(value: T): Immutable<T> { return freeze(JSON.parse(JSON.stringify(value)) as Immutable<T>); }
function identifier(value: unknown, path: string): asserts value is string {
  if (typeof value !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(value)) fail('Expected a stable identifier.', path);
}
function unique(values: readonly string[], path: string): void {
  const seen = new Set<string>();
  for (const id of values) { identifier(id, path); if (seen.has(id)) fail('Duplicate identity: ' + id, path); seen.add(id); }
}
function checked<T>(value: unknown, validator: ((value: unknown) => boolean) | undefined, name: string): T {
  wire(value);
  if (typeof validator !== 'function') fail('Generated ' + name + ' validator is required.', '', 'UNSUPPORTED');
  if (!validator(value)) fail('Record does not satisfy the generated ' + name + ' contract.');
  return value as T;
}
function vector(value: unknown, limit: number, path: string): Vec3 {
  if (!Array.isArray(value) || value.length !== 3 || value.some(number => typeof number !== 'number' || !Number.isFinite(number))) fail('Expected three finite coordinates.', path);
  if (value.some(number => Math.abs(number) > limit)) fail('Coordinate exceeds the supported numeric profile.', path, 'RESOURCE_LIMIT');
  return value as Vec3;
}
const dot = (a: Readonly<Vec3>, b: Readonly<Vec3>) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a: Readonly<Vec3>, b: Readonly<Vec3>): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

function latticeInfo(value: Immutable<Lattice>) {
  inspectJson(value, { maxBytes: 4096, maxDepth: 4, maxNodes: 32, maxArrayLength: 3, maxProperties: 3 });
  if (!value || Object.keys(value).sort().join(',') !== 'convention,unit,vectors' || value.unit !== 'angstrom' || value.convention !== 'row_vectors' || !Array.isArray(value.vectors) || value.vectors.length !== 3)
    fail('Lattice must contain three row vectors in angstrom.', 'lattice');
  const rows = value.vectors.map((row, index) => vector(row, structureProfile.maxRowLengthAngstrom, 'lattice.vectors.' + index)) as [Vec3, Vec3, Vec3];
  const lengths = rows.map(row => Math.hypot(...row));
  if (lengths.some(length => length < structureProfile.minRowLengthAngstrom || length > structureProfile.maxRowLengthAngstrom)) fail('Lattice row length exceeds the supported profile.', 'lattice.vectors', 'RESOURCE_LIMIT');
  // Verified against IUCr C 1.1.1.1-2: V=a·(b×c), reciprocal rows b×c/V,
  // c×a/V, a×b/V. ORNL uses basis columns; our stored row convention is transposed.
  const volume = dot(rows[0], cross(rows[1], rows[2]));
  if (!(volume > 0)) fail('Cell must be nonsingular and right-handed; handedness is never silently normalized.', 'lattice.vectors');
  if (volume < structureProfile.minVolumeAngstrom3 || volume / (lengths[0] * lengths[1] * lengths[2]) < structureProfile.minNormalizedVolume)
    fail('Cell is singular or too poorly conditioned for this floating-point profile.', 'lattice.vectors');
  return { rows, volume };
}
export function cellVolume(lattice: Immutable<Lattice>): number { return latticeInfo(lattice).volume; }

/** f is fractional; the result is Cartesian angstrom. No implicit wrapping. */
export function fractionalToCartesian(lattice: Immutable<Lattice>, fractional: Readonly<Vec3>): Readonly<Vec3> {
  inspectJson(fractional, { maxBytes: 256, maxDepth: 1, maxArrayLength: 3 });
  const f = vector(fractional, structureProfile.maxFractionalMagnitude, 'fractional'), { rows } = latticeInfo(lattice);
  const r: Vec3 = [0, 1, 2].map(axis => f[0] * rows[0][axis] + f[1] * rows[1][axis] + f[2] * rows[2][axis]) as Vec3;
  vector(r, structureProfile.maxCartesianMagnitudeAngstrom, 'cartesian'); return freeze(r);
}
/** r is Cartesian angstrom; reciprocal scalar products return fractional values. */
export function cartesianToFractional(lattice: Immutable<Lattice>, cartesian: Readonly<Vec3>): Readonly<Vec3> {
  inspectJson(cartesian, { maxBytes: 256, maxDepth: 1, maxArrayLength: 3 });
  const r = vector(cartesian, structureProfile.maxCartesianMagnitudeAngstrom, 'cartesian'), { rows: [a, b, c], volume } = latticeInfo(lattice);
  const f: Vec3 = [dot(r, cross(b, c)) / volume, dot(r, cross(c, a)) / volume, dot(r, cross(a, b)) / volume];
  vector(f, structureProfile.maxFractionalMagnitude, 'fractional'); return freeze(f);
}

export function validatePhase(value: unknown, contracts: StructureContracts): Immutable<Phase> {
  const phase = checked<Phase>(value, contracts.validatePhase, 'Phase'); unique(phase.structureIds, 'structureIds');
  if (phase.id === phase.compositionId || phase.structureIds.includes(phase.id)) fail('Phase, composition and structure identities must remain distinct.');
  return copy(phase);
}
export function validateSpecimen(value: unknown, contracts: StructureContracts): Immutable<Specimen> {
  const specimen = checked<Specimen>(value, contracts.validateSpecimen, 'Specimen');
  if (specimen.id === specimen.phaseId) fail('A specimen cannot reuse its phase identity.');
  return copy(specimen);
}
export function validateStructure(value: unknown, contracts: StructureContracts): StructureInspection {
  const structure = checked<Structure>(value, contracts.validateStructure, 'Structure');
  if (structure.id === structure.phaseId) fail('A structure cannot reuse its phase identity.');
  if (structure.sites.length > structureProfile.maxSites) fail('Structure exceeds the supported site count.', 'sites', 'RESOURCE_LIMIT');
  const volume = cellVolume(structure.lattice); unique(structure.sites.map(site => site.id), 'sites.id');
  let disordered = 0;
  for (const [index, site] of structure.sites.entries()) {
    vector(site.fractional, structureProfile.maxFractionalMagnitude, 'sites.' + index + '.fractional');
    fractionalToCartesian(structure.lattice, site.fractional);
    unique(site.species.map(item => item.element), 'sites.' + index + '.species');
    let total = 0; for (const item of site.species) total += item.occupancy;
    if (!(total > 0) || total > 1 + structureProfile.occupancySumTolerance) fail('Site occupancies must total more than zero and at most one within the declared tolerance.', 'sites.' + index + '.species');
    if (site.species.length !== 1 || site.species[0].occupancy !== 1) disordered++;
  }
  const diagnostics: Diagnostic[] = disordered ? [{ code: 'UNSUPPORTED_DISORDER', severity: 'warning', path: 'sites', evidenceIds: [],
    message: disordered + ' sites retain partial/mixed occupancies. Ordered atom calculations are unsupported; occupancy was not rounded or normalized.' }] : [];
  return freeze({ structure: copy(structure), volumeAngstrom3: volume, ordered: disordered === 0, diagnostics });
}
export function requireOrderedStructure(value: unknown, contracts: StructureContracts): Immutable<Structure> {
  const inspection = validateStructure(value, contracts);
  if (!inspection.ordered) fail('Partial or mixed occupancy requires an explicitly supported treatment.', 'sites', 'UNSUPPORTED');
  return inspection.structure;
}

/** Validate a complete loaded graph; this never merges phases by formula or geometry. */
export function validateIdentityRecords(input: { compositionIds: readonly string[]; phases: readonly unknown[]; structures: readonly unknown[]; specimens: readonly unknown[] }, contracts: StructureContracts) {
  wire(input);
  if (!Array.isArray(input.compositionIds) || !Array.isArray(input.phases) || !Array.isArray(input.structures) || !Array.isArray(input.specimens)) fail('Identity collections must be arrays.');
  if (input.compositionIds.length + input.phases.length + input.structures.length + input.specimens.length > structureProfile.maxRecords) fail('Loaded identity graph exceeds the supported record count.', '', 'RESOURCE_LIMIT');
  const phases = input.phases.map(value => validatePhase(value, contracts)), structures = input.structures.map(value => validateStructure(value, contracts)), specimens = input.specimens.map(value => validateSpecimen(value, contracts));
  if (structures.reduce((count, value) => count + value.structure.sites.length, 0) > structureProfile.maxSites) fail('Loaded identity graph exceeds the supported total site count.', 'structures', 'RESOURCE_LIMIT');
  unique([...input.compositionIds, ...phases.map(value => value.id), ...structures.map(value => value.structure.id), ...specimens.map(value => value.id)], 'identities');
  const compositions = new Set(input.compositionIds), phaseById = new Map(phases.map(value => [value.id, value])), structureById = new Map(structures.map(value => [value.structure.id, value.structure]));
  for (const phase of phases) {
    if (!compositions.has(phase.compositionId)) fail('Phase references an unloaded composition.', phase.id);
    for (const id of phase.structureIds) if (structureById.get(id)?.phaseId !== phase.id) fail('Phase/structure linkage is missing or inconsistent.', id);
  }
  for (const { structure } of structures) if (!phaseById.get(structure.phaseId)?.structureIds.includes(structure.id)) fail('Structure references an unloaded or inconsistent phase.', structure.id);
  for (const specimen of specimens) if (!phaseById.has(specimen.phaseId)) fail('Specimen references an unloaded phase.', specimen.id);
  return freeze({ compositionIds: [...input.compositionIds], phases, structures, specimens });
}

function repeats(value: unknown): Vec3 {
  if (Array.isArray(value) && value.some(Array.isArray)) fail('Only diagonal repeat tuples are supported; general/shear matrices are unsupported.', 'repeat', 'UNSUPPORTED');
  const repeat = vector(value, structureProfile.maxRepeat, 'repeat');
  if (repeat.some(number => !Number.isSafeInteger(number) || number < 1)) fail('Only positive integer diagonal repeats are supported.', 'repeat');
  return repeat;
}
function historyOf(value: unknown, structure: Immutable<Structure>): readonly SupercellStep[] {
  if (!value || typeof value !== 'object' || !('structure' in value)) return [];
  const wrapper = value as DerivedStructure;
  if (Object.keys(wrapper).sort().join(',') !== 'diagnostics,geometryStatus,history,structure' || wrapper.geometryStatus !== 'generated-unrelaxed' || !Array.isArray(wrapper.diagnostics) || !Array.isArray(wrapper.history) || wrapper.history.length < 1 || wrapper.history.length > structureProfile.maxHistory)
    fail('Invalid explicit structure-history wrapper.', 'history');
  let imageCount = 0; const identities = new Set<string>();
  for (const [index, step] of (wrapper.history as readonly SupercellStep[]).entries()) {
    if (!step || Object.keys(step).sort().join(',') !== 'kind,parentStructureId,parentSymmetry,repeat,siteImages,structureId' || step.kind !== 'diagonal-supercell' || !step.parentSymmetry || typeof step.parentSymmetry !== 'object' || Array.isArray(step.parentSymmetry)) fail('Unknown structural transformation.', 'history');
    identifier(step.parentStructureId, 'history'); identifier(step.structureId, 'history'); const repeat = repeats(step.repeat);
    if (step.parentStructureId === step.structureId || identities.has(step.structureId) || (index > 0 && wrapper.history[index - 1].structureId !== step.parentStructureId)) fail('Transformation identity chain is cyclic or inconsistent.', 'history');
    identities.add(step.parentStructureId); identities.add(step.structureId);
    if (!Array.isArray(step.siteImages) || !step.siteImages.length || step.siteImages.length > structureProfile.maxSites) fail('Invalid site-image lineage.', 'history');
    imageCount += step.siteImages.length;
    const earlier = index > 0 ? new Set(wrapper.history[index - 1].siteImages.map((image: SupercellSiteImage) => image.siteId)) : undefined;
    for (const image of step.siteImages) {
      if (!image || Object.keys(image).sort().join(',') !== 'parentSiteId,siteId,translation') fail('Invalid site-image lineage.', 'history');
      identifier(image.parentSiteId, 'history.siteImages'); const translation = vector(image.translation, structureProfile.maxRepeat, 'history.translation');
      if (translation.some((coordinate, axis) => !Number.isSafeInteger(coordinate) || coordinate < 0 || coordinate >= repeat[axis]) || (earlier && !earlier.has(image.parentSiteId))) fail('Invalid parent site or image translation.', 'history');
    }
    unique(step.siteImages.map((image: SupercellSiteImage) => image.siteId), 'history.siteImages');
  }
  if (imageCount > structureProfile.maxLineageImages) fail('Transformation history exceeds the supported image count.', 'history', 'RESOURCE_LIMIT');
  const last = wrapper.history.at(-1)!;
  const currentIds = new Set(structure.sites.map(site => site.id));
  if (last.structureId !== structure.id || last.siteImages.length !== structure.sites.length || last.siteImages.some((image: SupercellSiteImage) => !currentIds.has(image.siteId))) fail('History does not describe the current structure.', 'history');
  return wrapper.history;
}

/** Positive diagonal basis expansion only; no general integer/shear or symmetry reconstruction. */
export function diagonalSupercell(parent: Structure | DerivedStructure | Immutable<Structure>, repeatInput: Readonly<Vec3>, options: { id: string; siteIdPrefix?: string }, contracts: StructureContracts): DerivedStructure {
  wire(parent); wire(options); inspectJson(repeatInput, { maxBytes: 512, maxDepth: 4, maxNodes: 32, maxArrayLength: 3 });
  const wrapped = parent && typeof parent === 'object' && 'structure' in parent;
  const inspected = validateStructure(wrapped ? parent.structure : parent, contracts), source = inspected.structure;
  const history = JSON.parse(JSON.stringify(historyOf(parent, source))) as readonly SupercellStep[], repeat = repeats(repeatInput);
  identifier(options.id, 'id');
  if (options.id === source.id || options.id === source.phaseId || history.some(step => step.parentStructureId === options.id || step.structureId === options.id)) fail('Generated structure requires a new identity.', 'id');
  if (Object.keys(options).some(key => key !== 'id' && key !== 'siteIdPrefix')) fail('Unknown supercell option.');
  const prefix = options.siteIdPrefix ?? options.id; identifier(prefix, 'siteIdPrefix');
  if (prefix.length > 140) fail('Provide a siteIdPrefix of at most140 characters.', 'siteIdPrefix', 'RESOURCE_LIMIT');
  const copies = repeat[0] * repeat[1] * repeat[2], count = source.sites.length * copies;
  if (!Number.isSafeInteger(count) || copies > structureProfile.maxCopies || count > structureProfile.maxSites || history.length >= structureProfile.maxHistory || history.reduce((sum, step) => sum + step.siteImages.length, count) > structureProfile.maxLineageImages)
    fail('Supercell exceeds the copy/site/history profile before allocation.', 'repeat', 'RESOURCE_LIMIT');
  for (const axis of [0, 1, 2]) if (!source.periodic[axis] && repeat[axis] !== 1) fail('Cannot replicate a nonperiodic axis.', 'periodic', 'UNSUPPORTED');
  const lattice: Lattice = { unit: 'angstrom', convention: 'row_vectors', vectors: source.lattice.vectors.map((row, axis) => row.map(value => value * repeat[axis])) as Lattice['vectors'] };
  cellVolume(lattice);
  const sites: Site[] = [], images: SupercellSiteImage[] = [];
  // Verified by ORNL direct-space basis change (transposed for rows):
  // A'=diag(n)A and f'=(f+t)/n, so r'=r+t0*a+t1*b+t2*c; V'=n0*n1*n2*V.
  for (let i = 0; i < repeat[0]; i++) for (let j = 0; j < repeat[1]; j++) for (let k = 0; k < repeat[2]; k++) {
    const translation: Vec3 = [i, j, k];
    for (const site of source.sites) {
      const id = prefix + ':s' + sites.length.toString(36);
      sites.push({ id, fractional: site.fractional.map((value, axis) => (value + translation[axis]) / repeat[axis]) as Vec3,
        // Source was schema-validated: JSON cloning preserves its bounded 1..8 species tuple exactly.
        species: JSON.parse(JSON.stringify(site.species)) as Site['species'] });
      images.push({ siteId: id, parentSiteId: site.id, translation });
    }
  }
  if (!sites.length) fail('Generated structure must retain at least one site.', 'sites');
  const transformed: Structure = { id: options.id, kind: 'structure', phaseId: source.phaseId, lattice, sites: [sites[0], ...sites.slice(1)],
    periodic: [...source.periodic] as Structure['periodic'], symmetry: {},
    provenance: { ...JSON.parse(JSON.stringify(source.provenance)), origin: 'heuristic', extraction: 'derived', review: 'validated_schema',
      methodId: 'structure:diagonal-supercell', methodVersion: '1.0.0', inputIds: [source.id],
      limitations: [...new Set([...source.provenance.limitations, 'Generated diagonal-supercell representation; no relaxation, experimental discovery or inherited property evidence.', 'Parent symmetry metadata is not asserted for the transformed representation.'])] } };
  const result = validateStructure(transformed, contracts);
  const output: DerivedStructure = { structure: result.structure, diagnostics: result.diagnostics, geometryStatus: 'generated-unrelaxed',
    history: [...history, { kind: 'diagonal-supercell', parentStructureId: source.id, structureId: transformed.id, repeat, parentSymmetry: source.symmetry, siteImages: images }] };
  wire(output); return freeze(output);
}
