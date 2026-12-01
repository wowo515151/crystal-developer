import type { Lattice, Phase, Specimen, Structure, Vec3 } from '../../packages/contracts/generated/dtos.js';
import { cartesianToFractional, cellVolume, diagonalSupercell, fractionalToCartesian, requireOrderedStructure,
  structureProfile, validateIdentityRecords, validatePhase, validateSpecimen, validateStructure, type StructureContracts } from '../../packages/core/src/structures.ts';
import oracle from './reference-fixture.json' with { type: 'json' };

function check(value: unknown, message: string): asserts value { if (!value) throw new Error(message); }
function equal(actual: unknown, expected: unknown, message: string) { check(JSON.stringify(actual) === JSON.stringify(expected), message + ': ' + JSON.stringify(actual)); }
function near(actual: number, expected: number, message = 'Numeric fixture') { check(Math.abs(actual - expected) <= 1e-10 + 1e-12 * Math.abs(expected), message + ': ' + actual + ' vs ' + expected); }
function point(actual: readonly number[], expected: readonly number[]) { equal(actual.length, expected.length, 'Point length'); actual.forEach((value, index) => near(value, expected[index], 'Coordinate ' + index)); }
function rejected(action: () => unknown, code?: string) {
  let caught = false;
  try { action(); } catch (error) { caught = true; if (code) equal((error as { code?: string }).code, code, 'Expected structured failure'); }
  check(caught, 'Invalid input was accepted');
}
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const rational = (text: string) => { const [n, d] = text.split('/').map(Number); return n / (d ?? 1); };
export const fixtureLattice: Lattice = { unit: 'angstrom', convention: 'row_vectors', vectors: oracle.rows as Lattice['vectors'] };
export function structureFixture(id = 'structure:alpha', phaseId = 'phase:alpha'): Structure {
  return { id, kind: 'structure', phaseId, lattice: clone(fixtureLattice), periodic: [true, true, true],
    sites: [{ id: 'site:partial', fractional: [0.25, 0.5, 0.75], species: [{ element: 'Si', occupancy: 0.5 }] },
      { id: 'site:full', fractional: [0, 0, 0], species: [{ element: 'O', occupancy: 1 }] }],
    symmetry: { sourceLabel: 'synthetic P1 fixture', fullyExpanded: true },
    provenance: { origin: 'synthetic_fixture', extraction: 'direct_record', review: 'unreviewed', phaseMatch: 'unresolved',
      sources: [], methodId: 'fixture:structure-hand-oracle', methodVersion: '1', inputIds: [], limitations: ['Synthetic coordinate fixture, not an experimental phase or measured property.'] } };
}
function phaseFixture(id = 'phase:alpha', structureId = 'structure:alpha'): Phase {
  return { id, kind: 'phase', compositionId: 'composition:silica', formulaLabel: 'SiO2', label: id,
    structureIds: [structureId], provenance: clone(structureFixture().provenance) };
}
function specimenFixture(): Specimen {
  return { id: 'specimen:one', kind: 'specimen', phaseId: 'phase:alpha', form: 'powder',
    processingHistoryIds: ['process:anneal', 'process:anneal'], conditions: { doping: { status: 'unknown' }, temperature: { value: '293.15', unit: 'K' } },
    provenance: clone(structureFixture().provenance) };
}

export function runStructureChecks(contracts: StructureContracts, onCheck: (name: string) => void = () => {}) {
  const checks: { name: string; state: 'passed' }[] = [];
  const test = (name: string, run: () => void) => { run(); checks.push({ name, state: 'passed' }); onCheck(name); };
  test('orthogonal-unit-and-half-coordinate-independent-fixture', () => {
    const lattice: Lattice = { unit: 'angstrom', convention: 'row_vectors', vectors: [[25.12, 0, 0], [0, 39.50, 0], [0, 0, 45.07]] };
    near(cellVolume(lattice), 44720.2568); point(fractionalToCartesian(lattice, [0.5, 0.5, 0.5]), [12.56, 19.75, 22.535]);
    point(cartesianToFractional(lattice, [12.56, 19.75, 22.535]), [0.5, 0.5, 0.5]);
  });
  test('skew-row-basis-hand-fraction-oracle', () => {
    equal(cellVolume(fixtureLattice), rational(oracle.volume), 'Triple-product volume');
    point(fractionalToCartesian(fixtureLattice, oracle.fractional.map(rational) as Vec3), oracle.cartesian.map(rational));
    point(cartesianToFractional(fixtureLattice, oracle.cartesian.map(rational) as Vec3), oracle.fractional.map(rational));
  });
  test('rotated-right-handed-cell-and-unwrapped-translations', () => {
    const rotated: Lattice = { unit: 'angstrom', convention: 'row_vectors', vectors: [[0, 2, 0], [-3, 0, 0], [0, 0, 4]] };
    equal(cellVolume(rotated), 24, 'Rotated volume'); point(fractionalToCartesian(rotated, [0.25, 0.5, 0.75]), [-1.5, 0.5, 3]);
    for (const f of [[0, 0, 0], [1, 0, 0], [-2, 3.25, 0.4], [1000, -2000, 0.125]] as Vec3[])
      point(cartesianToFractional(fixtureLattice, fractionalToCartesian(fixtureLattice, f)), f);
    point(fractionalToCartesian(fixtureLattice, [1.25, 2.5, 0.75]), oracle.supercell.cartesian.map(rational));
  });
  test('singular-left-handed-and-nearly-collinear-cells-rejected', () => {
    for (const vectors of [[[1, 0, 0], [1, 0, 0], [0, 0, 1]], [[2, 0, 0], [1, 3, 0], [0, 0, -4]], [[1, 0, 0], [1, 1e-11, 0], [0, 0, 1]]] as Lattice['vectors'][])
      rejected(() => cellVolume({ ...fixtureLattice, vectors }), 'VALIDATION_FAILED');
  });
  test('finite-scale-coordinate-and-unit-profile-bounds', () => {
    for (const value of [1e308, 1e7, 1e-7]) rejected(() => cellVolume({ ...fixtureLattice, vectors: [[value, 0, 0], [0, 1, 0], [0, 0, 1]] }), 'RESOURCE_LIMIT');
    for (const value of [NaN, Infinity, -Infinity]) rejected(() => cellVolume({ ...fixtureLattice, vectors: [[value, 0, 0], [0, 1, 0], [0, 0, 1]] }), 'SERIALIZATION_INVALID');
    rejected(() => fractionalToCartesian(fixtureLattice, [1000001, 0, 0]), 'RESOURCE_LIMIT'); rejected(() => cartesianToFractional(fixtureLattice, [1e10, 0, 0]), 'RESOURCE_LIMIT');
    rejected(() => cellVolume({ ...fixtureLattice, unit: 'nm' } as unknown as Lattice), 'VALIDATION_FAILED');
    rejected(() => cellVolume({ ...fixtureLattice, convention: 'column_vectors' } as unknown as Lattice), 'VALIDATION_FAILED');
    near(cellVolume({ ...fixtureLattice, vectors: [[1e-6, 0, 0], [0, 1, 0], [0, 0, 1]] }), 1e-6);
  });
  test('strict-dtos-deep-frozen-without-freezing-or-mutating-input', () => {
    const value = structureFixture(), before = JSON.stringify(value), result = validateStructure(value, contracts);
    check(Object.isFrozen(result.structure) && Object.isFrozen(result.structure.sites[0].species[0]), 'Structure not deeply frozen');
    check(!Object.isFrozen(value) && !Object.isFrozen(value.sites[0].species[0]), 'Caller input was frozen');
    equal(JSON.stringify(value), before, 'Caller input changed'); value.sites[0].species[0].occupancy = 0.25;
    equal(result.structure.sites[0].species[0].occupancy, 0.5, 'Mutable occupancy alias retained');
    rejected(() => validateStructure({ ...structureFixture(), extra: true }, contracts), 'VALIDATION_FAILED');
  });
  test('wire-accessors-cycles-classes-and-sparse-arrays-rejected', () => {
    let calls = 0; const accessor = Object.defineProperty({}, 'id', { enumerable: true, get() { calls++; return 'x'; } });
    rejected(() => validateStructure(accessor, contracts), 'SERIALIZATION_INVALID'); equal(calls, 0, 'Getter executed');
    const cycle: { self?: unknown } = {}; cycle.self = cycle; rejected(() => validateStructure(cycle, contracts), 'SERIALIZATION_INVALID');
    rejected(() => validateStructure(new Date(), contracts), 'SERIALIZATION_INVALID');
    const sparse = structureFixture(); delete (sparse.sites[0].fractional as unknown[])[1]; rejected(() => validateStructure(sparse, contracts), 'SERIALIZATION_INVALID');
  });
  test('partial-and-mixed-occupancy-preserved-with-unsupported-diagnostic', () => {
    const value = structureFixture(); value.sites[0].species = [{ element: 'Si', occupancy: 0.25 }, { element: 'Ge', occupancy: 0.5 }];
    const result = validateStructure(value, contracts); equal(result.ordered, false, 'Disorder flag');
    equal(result.structure.sites[0].species, value.sites[0].species, 'Occupancy normalized'); equal(result.diagnostics[0].code, 'UNSUPPORTED_DISORDER', 'Missing diagnostic');
    rejected(() => requireOrderedStructure(value, contracts), 'UNSUPPORTED');
    rejected(() => requireOrderedStructure({ ...result, ordered: true }, contracts), 'VALIDATION_FAILED');
    const ordered = structureFixture(); ordered.sites[0].species[0].occupancy = 1; equal(requireOrderedStructure(ordered, contracts).id, ordered.id, 'Ordered gate');
  });
  test('duplicate-site-species-and-invalid-occupancy-rejected', () => {
    const duplicate = structureFixture(); duplicate.sites[1].id = duplicate.sites[0].id; rejected(() => validateStructure(duplicate, contracts), 'VALIDATION_FAILED');
    for (const species of [[{ element: 'Si', occupancy: -0.1 }], [{ element: 'Si', occupancy: 1.1 }], [{ element: 'Si', occupancy: 0 }],
      [{ element: 'Si', occupancy: 0.7 }, { element: 'Ge', occupancy: 0.5 }], [{ element: 'Si', occupancy: 0.5 }, { element: 'Si', occupancy: 0.5 }]]) {
      const invalid = structureFixture(); invalid.sites[0].species = species as Structure['sites'][number]['species']; rejected(() => validateStructure(invalid, contracts), 'VALIDATION_FAILED');
    }
    const unknown = structureFixture(); (unknown.sites[0].species[0] as { element: string }).element = 'Xx'; rejected(() => validateStructure(unknown, contracts), 'VALIDATION_FAILED');
  });
  test('occupancy-tolerance-is-declared-without-rounding', () => {
    const value = structureFixture(); value.sites[0].species = [{ element: 'Si', occupancy: 0.5 }, { element: 'Ge', occupancy: 0.5 + 1e-13 }];
    const result = validateStructure(value, contracts); const retained = result.structure.sites[0].species[1]; check(retained, 'Second species discarded'); equal(retained.occupancy, 0.5 + 1e-13, 'Tolerance silently normalized'); equal(result.ordered, false, 'Tolerance claimed ordered');
    value.sites[0].species[1].occupancy = 0.5 + 1e-9; rejected(() => validateStructure(value, contracts), 'VALIDATION_FAILED');
  });
  test('phase-and-specimen-fields-remain-distinct-and-preserved', () => {
    const phase = validatePhase(phaseFixture(), contracts), specimen = specimenFixture(), frozen = validateSpecimen(specimen, contracts);
    equal(frozen.conditions, specimen.conditions, 'Conditions changed'); equal(frozen.processingHistoryIds, specimen.processingHistoryIds, 'Processing history changed');
    check(Object.isFrozen(frozen.conditions), 'Specimen conditions not frozen'); check(phase.id !== frozen.id, 'Phase/specimen identities collapsed'); equal(phase.kind, 'phase', 'Phase kind changed'); equal(frozen.kind, 'specimen', 'Specimen kind changed');
    rejected(() => validatePhase({ ...phaseFixture(), id: 'composition:silica' }, contracts), 'VALIDATION_FAILED');
    rejected(() => validateSpecimen({ ...specimenFixture(), id: 'phase:alpha' }, contracts), 'VALIDATION_FAILED');
  });
  test('same-formula-polymorph-identities-do-not-merge', () => {
    const beta = structureFixture('structure:beta', 'phase:beta'); beta.lattice.vectors[0][0] = 2.5;
    const graph = validateIdentityRecords({ compositionIds: ['composition:silica'], phases: [phaseFixture(), phaseFixture('phase:beta', 'structure:beta')],
      structures: [structureFixture(), beta], specimens: [specimenFixture(), { ...specimenFixture(), id: 'specimen:crystal', form: 'single-crystal' }] }, contracts);
    equal(graph.phases.length, 2, 'Polymorphs merged'); equal(graph.phases[0].compositionId, graph.phases[1].compositionId, 'Composition mismatch');
    check(graph.structures[0].structure.id !== graph.structures[1].structure.id, 'Structure identity merged'); equal(graph.specimens.map(value => value.form), ['powder', 'single-crystal'], 'Specimen form transferred');
    const sameGeometry = structureFixture('structure:other-source', 'phase:other-source');
    equal(validateIdentityRecords({ compositionIds: ['composition:silica'], phases: [phaseFixture(), phaseFixture('phase:other-source', sameGeometry.id)], structures: [structureFixture(), sameGeometry], specimens: [] }, contracts).phases.length, 2, 'Geometry similarity merged independent identities');
  });
  test('identity-graph-cross-kind-duplicates-and-missing-links-rejected', () => {
    const graph = { compositionIds: ['composition:silica'], phases: [phaseFixture()], structures: [structureFixture()], specimens: [specimenFixture()] };
    const missing = clone(graph); missing.compositionIds = []; rejected(() => validateIdentityRecords(missing, contracts), 'VALIDATION_FAILED');
    const unlinked = clone(graph); unlinked.phases[0].structureIds = []; rejected(() => validateIdentityRecords(unlinked, contracts), 'VALIDATION_FAILED');
    const duplicate = clone(graph); duplicate.specimens[0].id = duplicate.structures[0].id; rejected(() => validateIdentityRecords(duplicate, contracts), 'VALIDATION_FAILED');
    const badSpecimen = clone(graph); badSpecimen.specimens[0].phaseId = 'phase:missing'; rejected(() => validateIdentityRecords(badSpecimen, contracts), 'VALIDATION_FAILED');
  });
  test('supercell-counts-volume-occupancy-and-hand-image-oracle', () => {
    const parent = structureFixture(), result = diagonalSupercell(parent, oracle.supercell.repeats as Vec3, { id: 'structure:supercell' }, contracts);
    equal(result.structure.sites.length, oracle.occupancy.sixCopiesSites, 'Site count'); near(cellVolume(result.structure.lattice), rational(oracle.supercell.volume));
    let weighted = 0; for (const site of result.structure.sites) for (const item of site.species) weighted += item.occupancy;
    equal(weighted, rational(oracle.occupancy.sixCopiesWeightedOccupancy), 'Weighted occupancy count'); check(weighted !== result.structure.sites.length, 'Partial occupancy became full atoms');
    const image = result.history[0].siteImages.find(value => value.parentSiteId === 'site:partial' && JSON.stringify(value.translation) === JSON.stringify(oracle.supercell.imageTranslation)); check(image, 'Independent image missing');
    const site = result.structure.sites.find(value => value.id === image.siteId); check(site, 'Generated site missing');
    point(site.fractional, oracle.supercell.fractional.map(rational)); point(fractionalToCartesian(result.structure.lattice, site.fractional), oracle.supercell.cartesian.map(rational));
    equal(new Set(result.structure.sites.map(value => value.id)).size, 12, 'Generated site IDs not unique');
    check(contracts.validateStructure(result.structure), 'Generated DTO rejected'); equal(result.diagnostics[0].code, 'UNSUPPORTED_DISORDER', 'Disorder warning lost');
  });
  test('supercell-cartesian-image-equivalence-every-site', () => {
    const parent = structureFixture(), result = diagonalSupercell(parent, [2, 3, 1], { id: 'structure:images' }, contracts);
    for (const image of result.history[0].siteImages) {
      const original = parent.sites.find(value => value.id === image.parentSiteId)!, generated = result.structure.sites.find(value => value.id === image.siteId)!;
      const translated = original.fractional.map((value, axis) => value + image.translation[axis]) as Vec3;
      point(fractionalToCartesian(result.structure.lattice, generated.fractional), fractionalToCartesian(parent.lattice, translated));
      equal(generated.species, original.species, 'Species occupancy changed');
    }
  });
  test('generated-identity-history-symmetry-and-nonexperimental-status', () => {
    const parent = structureFixture(); parent.provenance.origin = 'experimental'; parent.provenance.review = 'reviewed_source';
    const before = JSON.stringify(parent), result = diagonalSupercell(parent, [2, 1, 1], { id: 'structure:generated' }, contracts);
    equal(JSON.stringify(parent), before, 'Parent changed'); equal(result.geometryStatus, 'generated-unrelaxed', 'Generated status missing');
    equal(result.structure.provenance.origin, 'heuristic', 'Experimental status inherited'); equal(result.structure.provenance.extraction, 'derived', 'Derivation missing');
    equal(result.structure.provenance.phaseMatch, parent.provenance.phaseMatch, 'Phase matching upgraded'); equal(result.structure.provenance.inputIds, [parent.id], 'Parent provenance missing');
    equal(result.history[0].parentSymmetry, parent.symmetry, 'Parent symmetry lost'); equal(result.structure.symmetry, {}, 'Parent symmetry silently asserted for supercell');
    check(!Object.hasOwn(result.structure, 'history'), 'Strict DTO silently extended'); check(result.history.length === 1 && Object.isFrozen(result.history[0].siteImages), 'Explicit immutable history missing');
  });
  test('history-chain-preserved-and-input-serialization-not-frozen', () => {
    const first = diagonalSupercell(structureFixture(), [2, 1, 1], { id: 'structure:first' }, contracts);
    const mutable = clone(first), second = diagonalSupercell(mutable, [1, 2, 1], { id: 'structure:second' }, contracts);
    equal(second.history.length, 2, 'History discarded'); equal(second.history[1].parentStructureId, first.structure.id, 'Parent identity missing');
    equal(second.structure.sites.length, 8, 'Chained count'); check(!Object.isFrozen(mutable.history), 'Input history was frozen');
    rejected(() => diagonalSupercell(second, [1, 1, 1], { id: 'structure:first' }, contracts), 'VALIDATION_FAILED');
    const forged = clone(first) as unknown as { history: { structureId: string }[] }; forged.history[0].structureId = 'structure:wrong';
    rejected(() => diagonalSupercell(forged as unknown as Structure, [1, 1, 1], { id: 'structure:forged' }, contracts), 'VALIDATION_FAILED');
  });
  test('positive-diagonal-shape-and-nonperiodic-restrictions', () => {
    for (const repeat of [[0, 1, 1], [-1, 1, 1], [1.5, 1, 1]] as Vec3[]) rejected(() => diagonalSupercell(structureFixture(), repeat, { id: 'structure:invalid' }, contracts), 'VALIDATION_FAILED');
    rejected(() => diagonalSupercell(structureFixture(), [[1, 1, 0], [0, 1, 0], [0, 0, 1]] as unknown as Vec3, { id: 'structure:shear' }, contracts), 'UNSUPPORTED');
    const slab = structureFixture(); slab.periodic = [true, true, false];
    rejected(() => diagonalSupercell(slab, [1, 1, 2], { id: 'structure:invalid-z' }, contracts), 'UNSUPPORTED');
    equal(diagonalSupercell(slab, [2, 1, 1], { id: 'structure:slab' }, contracts).structure.periodic, slab.periodic, 'Periodicity changed');
  });
  test('preallocation-repeat-site-and-numeric-overflow-bounds', () => {
    for (const repeat of [[33, 1, 1], [32, 32, 1], [Number.MAX_SAFE_INTEGER, 1, 1]] as Vec3[]) rejected(() => diagonalSupercell(structureFixture(), repeat, { id: 'structure:large' }, contracts), 'RESOURCE_LIMIT');
    const many = structureFixture(); const extra = Array.from({ length: 19 }, (_, index) => ({ ...clone(many.sites[0]), id: 'site:' + index })); many.sites = [clone(many.sites[0]), ...extra];
    rejected(() => diagonalSupercell(many, [8, 8, 8], { id: 'structure:too-many' }, contracts), 'RESOURCE_LIMIT');
    const enormous = structureFixture(); enormous.lattice.vectors = [[1e6, 0, 0], [0, 1, 0], [0, 0, 1]];
    rejected(() => diagonalSupercell(enormous, [2, 1, 1], { id: 'structure:too-wide' }, contracts), 'RESOURCE_LIMIT');
    equal(diagonalSupercell(structureFixture(), [8, 8, 8], { id: 'structure:copy-boundary' }, contracts).structure.sites.length, 1024, 'Exact copy bound');
  });
  test('new-id-prefix-and-explicit-history-boundary', () => {
    const parent = structureFixture(); rejected(() => diagonalSupercell(parent, [1, 1, 1], { id: parent.id }, contracts), 'VALIDATION_FAILED');
    const longId = 's'.repeat(160); rejected(() => diagonalSupercell(parent, [1, 1, 1], { id: longId }, contracts), 'RESOURCE_LIMIT');
    equal(diagonalSupercell(parent, [1, 1, 1], { id: longId, siteIdPrefix: 'sites:long' }, contracts).structure.id, longId, 'Valid long identity lost');
    let result = diagonalSupercell(parent, [1, 1, 1], { id: 'structure:history-0' }, contracts);
    for (let index = 1; index < structureProfile.maxHistory; index++) result = diagonalSupercell(result, [1, 1, 1], { id: 'structure:history-' + index }, contracts);
    equal(result.history.length, structureProfile.maxHistory, 'History boundary');
    rejected(() => diagonalSupercell(result, [1, 1, 1], { id: 'structure:history-over' }, contracts), 'RESOURCE_LIMIT');
  });
  return checks;
}
