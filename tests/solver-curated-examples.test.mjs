import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { getCuratedExample, publicSolverList } from '../dataviewer/solvers/registry.mjs';
import { openChemLibParallelExample } from '../dataviewer/solvers/adapters/openchemlib-captured-parallel.mjs';
import { molstarTMAlignExample } from '../dataviewer/solvers/adapters/molstar-tmalign-example.mjs';
import { normalizeQftRHFInput } from '../dataviewer/solvers/adapters/qft-rhf-sto3g-contract.mjs';
import catalogue from '../dataviewer/solvers/catalogue.json' with { type: 'json' };

const fixture = (path, expectedSha256, expectedBytes = null) => {
  const bytes = readFileSync(new URL(path, import.meta.url));
  assert.equal(createHash('sha256').update(bytes).digest('hex'), expectedSha256);
  if (expectedBytes !== null) assert.equal(bytes.length, expectedBytes);
  return JSON.parse(bytes.toString('utf8'));
};
const huckel = fixture('./fixtures/huckel-analytic-reference.json', '7eb7010c75245975a308371a6315303c15c95428a4ddfb1b8f5ddd3f7a5483ac');
const huckelFused = fixture('./fixtures/huckel-fused-graph-reference.json', 'db99fdbf12d6fd2aa6b406122244af857ebd8a743d59573e428e25ff38418b31', 74731);
const gnm = fixture('./fixtures/first-party-gnm-cube-reference.json', '729f70f4059ad2b1a4f65917de302507404dd018f25e62931ef8215d38a1354a');
const nmajsVariety = fixture('./fixtures/nmajs-gnm-analytical-variety-reference.json', 'ddee582669c66b9844522ef18266028aede7e08cc1595c475b160c707c7e9a17');
const anmBytes = readFileSync(new URL('./fixtures/first-party-anm-tetrahedron-reference.json', import.meta.url));
assert.equal(createHash('sha256').update(anmBytes).digest('hex'), '91c84fb9700f0a151305a8c60eda1948cacd6145d5351fd3ff9297d397cbf4f1');
const anm = JSON.parse(anmBytes.toString('utf8'));
const distanceBytes = readFileSync(new URL('./fixtures/first-party-distance-geometry-reference.json', import.meta.url));
assert.equal(createHash('sha256').update(distanceBytes).digest('hex'), '8a36548a096718208f1e391cec4910e740bf1ab132091f75bd963d9a4c33ffe4');
const distance = JSON.parse(distanceBytes.toString('utf8'));
const properSuperposition = fixture('./fixtures/first-party-proper-rigid-superposition-reference.json', 'c706f4716327ab14b288fc20dd0bd218f9fab213ec33a01d6261504630b52acd');
const weightedProperSuperposition = fixture('./fixtures/first-party-weighted-proper-superposition-reference.json', 'b7d45d107dd895e7e8255cc619913b0f7319725eac6e57eb40df1fe82c2da3d2', 82531);
assert.equal(weightedProperSuperposition.cases.length, 4);
assert.equal(weightedProperSuperposition.numericReferenceScalarCountPerActorPhase, 92);
const properOblique = fixture('./fixtures/first-party-proper-rigid-superposition-oblique-reference.json', 'e801ebf99bf3f02e0f0043e08e5e06b6ef49e5fc908e8eac3ee62bb5bcb8919b', 1945);
const massInertia = fixture('./fixtures/first-party-mass-inertia-reference.json', 'c67720e480b8d60cbd1d141a042332d9f7ad21106c92d885f3df2726c65103a3', 25709);
const openmmLJ = fixture('./fixtures/openmm-lj-curated-reference.json', 'e369866f9c6ac5fccad987d3bf1672cdf01b13472f187927f3aba8f6fee2bd7d', 8302);
const openmmHarmonicBond = fixture('./fixtures/openmm-harmonic-bond-curated-reference.json', '7fa47123311b592a28c99b68712d783d0e42092994a8fb292f8b7c56c98ca7b5', 10900);
const openmmHarmonicAngle = fixture('./fixtures/openmm-harmonic-angle-curated-reference.json', '798c0fb4a655fa4a1028542fefe0cb9e5af24f6bb9b29bf13423359f0dce226f', 50025);
const lammpsLJ = fixture('./fixtures/lammps-lj-curated-reference.json', 'fa97bc574efdcfcfbb516a5b39a12640ad4e055edfbb3f2aa3a32075852181e0', 24323);
const harmonicValence = fixture('./fixtures/lammps-harmonic-valence-reference.json', '59502e763f862de9f3cb6d6b6f1465d00cc168fae8713d5db4a542841b12b724', 47417);
const harmonicDihedralInputs = [{"id":"dihedral-cis-plus-n1","input":{"name":"dihedral-cis-plus-n1","coordinatesReduced":[[0,1,0],[0,0,0],[1,0,0],[1,1,0]],"siteLabels":["P1","P2","P3","P4"],"bonds":[{"i":0,"j":1,"forceConstant":0,"equilibriumDistance":1},{"i":1,"j":2,"forceConstant":0,"equilibriumDistance":1},{"i":2,"j":3,"forceConstant":0,"equilibriumDistance":1}],"angles":[],"dihedrals":[{"i":0,"j":1,"k":2,"l":3,"forceConstant":2,"sign":1,"multiplicity":1}]}},{"id":"dihedral-trans-plus-n1","input":{"name":"dihedral-trans-plus-n1","coordinatesReduced":[[0,1,0],[0,0,0],[1,0,0],[1,-1,0]],"siteLabels":["P1","P2","P3","P4"],"bonds":[{"i":0,"j":1,"forceConstant":0,"equilibriumDistance":1},{"i":1,"j":2,"forceConstant":0,"equilibriumDistance":1},{"i":2,"j":3,"forceConstant":0,"equilibriumDistance":1}],"angles":[],"dihedrals":[{"i":0,"j":1,"k":2,"l":3,"forceConstant":2,"sign":1,"multiplicity":1}]}},{"id":"dihedral-orthogonal-minus-n2","input":{"name":"dihedral-orthogonal-minus-n2","coordinatesReduced":[[0,1,0],[0,0,0],[1,0,0],[1,0,1]],"siteLabels":["P1","P2","P3","P4"],"bonds":[{"i":0,"j":1,"forceConstant":0,"equilibriumDistance":1},{"i":1,"j":2,"forceConstant":0,"equilibriumDistance":1},{"i":2,"j":3,"forceConstant":0,"equilibriumDistance":1}],"angles":[],"dihedrals":[{"i":0,"j":1,"k":2,"l":3,"forceConstant":1.5,"sign":-1,"multiplicity":2}]}},{"id":"dihedral-orthogonal-plus-n0","input":{"name":"dihedral-orthogonal-plus-n0","coordinatesReduced":[[0,1,0],[0,0,0],[1,0,0],[1,0,1]],"siteLabels":["P1","P2","P3","P4"],"bonds":[{"i":0,"j":1,"forceConstant":0,"equilibriumDistance":1},{"i":1,"j":2,"forceConstant":0,"equilibriumDistance":1},{"i":2,"j":3,"forceConstant":0,"equilibriumDistance":1}],"angles":[],"dihedrals":[{"i":0,"j":1,"k":2,"l":3,"forceConstant":1.25,"sign":1,"multiplicity":0}]}},{"id":"dihedral-cis-minus-n0","input":{"name":"dihedral-cis-minus-n0","coordinatesReduced":[[0,1,0],[0,0,0],[1,0,0],[1,1,0]],"siteLabels":["P1","P2","P3","P4"],"bonds":[{"i":0,"j":1,"forceConstant":0,"equilibriumDistance":1},{"i":1,"j":2,"forceConstant":0,"equilibriumDistance":1},{"i":2,"j":3,"forceConstant":0,"equilibriumDistance":1}],"angles":[],"dihedrals":[{"i":0,"j":1,"k":2,"l":3,"forceConstant":3,"sign":-1,"multiplicity":0}]}},{"id":"dihedral-two-components-mixed-bond","input":{"name":"dihedral-two-components-mixed-bond","coordinatesReduced":[[0,1,0],[0,0,0],[1,0,0],[1,1,0],[4,1,0],[4,0,0],[5,0,0],[5,-1,0]],"siteLabels":["P1","P2","P3","P4","P5","P6","P7","P8"],"bonds":[{"i":0,"j":1,"forceConstant":2,"equilibriumDistance":0.5},{"i":1,"j":2,"forceConstant":0,"equilibriumDistance":1},{"i":2,"j":3,"forceConstant":0,"equilibriumDistance":1},{"i":4,"j":5,"forceConstant":0,"equilibriumDistance":1},{"i":5,"j":6,"forceConstant":0,"equilibriumDistance":1},{"i":6,"j":7,"forceConstant":0,"equilibriumDistance":1}],"angles":[{"i":0,"center":1,"j":2,"forceConstant":3,"equilibriumDegrees":90}],"dihedrals":[{"i":0,"j":1,"k":2,"l":3,"forceConstant":0.5,"sign":1,"multiplicity":2},{"i":4,"j":5,"k":6,"l":7,"forceConstant":0.75,"sign":-1,"multiplicity":3}]}}];
const harmonicInputs = [
  { id: 'harmonic-bond-baseline', input: { name: 'bond-baseline', coordinatesReduced: [[0,0,0],[2,0,0]], siteLabels: ['A','B'], bonds: [{ i:0,j:1,forceConstant:2,equilibriumDistance:1.5 }], angles: [] } },
  { id: 'harmonic-bond-force-constant-scale', input: { name: 'bond-force-constant-scale', coordinatesReduced: [[0,0,0],[2,0,0]], siteLabels: ['A','B'], bonds: [{ i:0,j:1,forceConstant:4,equilibriumDistance:1.5 }], angles: [] } },
  { id: 'harmonic-angle-right-angle', input: { name: 'angle-right-angle', coordinatesReduced: [[0,0,0],[2,0,0],[2,2,0]], siteLabels: ['A','B','C'], bonds: [], angles: [{ i:0,center:1,j:2,forceConstant:2,equilibriumDegrees:60 }] } },
  { id: 'harmonic-combined-bond-and-angle', input: { name: 'combined-bond-and-angle', coordinatesReduced: [[0,0,0],[2,0,0],[2,2,0]], siteLabels: ['A','B','C'], bonds: [{ i:0,j:1,forceConstant:2,equilibriumDistance:1.5 }], angles: [{ i:0,center:1,j:2,forceConstant:2,equilibriumDegrees:60 }] } },
];
const pointCharge = fixture('./fixtures/first-party-point-charge-coulomb-reference.json', '230a832790474ab0318de757c3978953788a2af17208beabbe3ad750f6398003', 58182);
const coulombProbes = fixture('./fixtures/first-party-coulomb-field-probes-reference.json', 'f0cbb43bf31680b3a81a081858fd46ce97b88b6c23a19a5b34eeac15a5dd102b', 108742);
const debye = fixture('./fixtures/first-party-debye-point-scattering-reference.json', 'f4ed5a6cde02a644cc48c4da0be6263d8707a6e8cb40c8b6b45cb24dd32f9581', 48707);
const debyeQ = fixture('./fixtures/first-party-debye-q-response-reference.json', '40fc70ecab6a4b1d97e27cdc82c47d085553ca759842049dd7fc41c1525978bb', 7681);
const debyeTetrahedron = {
  id: 'debye-equal-tetrahedron-decomposition', label: 'Equal tetrahedron: self and pair terms',
  input: { name: 'debye-equal-tetrahedron-decomposition',
    coordinatesReduced: [[1, 1, 1], [1, -1, -1], [-1, 1, -1], [-1, -1, 1]],
    weightsReduced: [1, 1, 1, 1], qValuesReduced: [0, 1.1107207345395915, 1.666081101809387],
    siteLabels: ['A', 'B', 'C', 'D'] },
};
const pairHistogram = fixture('./fixtures/first-party-pair-distance-histogram-reference.json', '78f29379a53d26e2f639d256a67f6b5608c57ca473b51a56171bb268b8c381be', 3291);
const pairHistogramChooserCases = JSON.parse(JSON.stringify(pairHistogram.cases));
const sphereUnion = fixture('./fixtures/first-party-sphere-union-area-reference.json', '42dbe097002714db3ed67515af035df83f2d9b0e2e4802aaeed690710e3a5df2', 3415);
const sphereUnionChooserCases = ['disjoint-spheres', 'equal-partial-overlap-x-axis', 'unequal-concentric-containment']
  .map(id => ({ id, input: sphereUnion.cases.find(item => item.id === id).input }));
const coulombMatrixSpectrum = fixture('./fixtures/first-party-coulomb-matrix-spectrum-reference.json', 'fa55020b365649a3967bb5bf55f8f65d2979eb775663002ad398be85f5e39f00', 1944);
const coulombMatrixSpectrumChooserCases = coulombMatrixSpectrum.cases.map(item => ({ id: item.id, input: item.input }));
assert.equal(debyeQ.rootReference.sha256, '7b624a935f295757fed5a9a502a8ac4034a6ae6d7b9805d791f3f89f5eb01530');
assert.deepEqual(debyeQ.tolerances, debye.tolerances);
const signedTorsion = fixture('./fixtures/first-party-signed-torsion-geometry-reference.json', 'd6ddbe62a0ade9bfc3bd3cc473a0deb32574478b211ef99d8dc2c5a0d58e7a56', 111621);
const graphAutomorphism = fixture('./fixtures/first-party-graph-automorphism-reference.json', '55389de6eb09f46cb69e0a7935070266512f31ad364b904855a7dbc47c6c7291', 19764);
const graphSiteBuilderSource = readFileSync(new URL('../scripts/build-dataviewer-site.mjs', import.meta.url), 'utf8');
const graphBrowserCheckerSource = readFileSync(new URL('../scripts/check-browser-solvers.mjs', import.meta.url), 'utf8');
const morse = fixture('./fixtures/first-party-morse-bond-graph-reference.json', '54b79e005231f84fe0c23318bedf4a9d75123f3decde31e34d87ec56ffbbbc4c', 60236);
const openChemLibVariety = fixture('./fixtures/openchemlib-mmff94-variety-contract.json', '467cb199e2791ddbafaa4572e9aa98ae4ba25e21141365adf1b268d83b38a5bf', 2040);
const qftVariety = fixture('./fixtures/qft-rhf-sto3g-curated-inputs.json', 'cf35eca385e2f9e19078b73a40b327713cf885e0cff37d24d9ed654560fd140e', 7363);
const rdkitDescriptorFixture = fixture('./fixtures/rdkit-descriptors-reference.json', '57354a3e1087813f7995f2937be883f463e4f94782743c9ba9eaafb033e8d37f', 4616);
assert.equal(rdkitDescriptorFixture.cases.length, 3, 'the original RDKit input fixture remains available to held synthetic tests only');
const rigidRotor = fixture('./fixtures/first-party-linear-rigid-rotor-reference.json', '49cba91e166156e235cc19abd4f13f4e216de3e11d4046d6a093b02eb01dfa94', 2515);
const cellGeometry = fixture('./fixtures/first-party-cell-reciprocal-plane-reference.json', '88ae07969ba511ebeb4a55662f6f0aed07839d7f77610f613586ccf7d7ed0f0a', 8441);
const fractionalPhaseSum = fixture('./fixtures/first-party-fractional-phase-sum-reference.json', '5fa58c8428060de8588fe95ec7859f5dc0c0c681e2b456ce53095e7e3ed601c9', 2613);

const massWeightedAnmExamples = [{"id":"mass-anm-tetrahedron-unit-full","input":{"name":"mass-anm-tetrahedron-unit-full","coordinatesAngstrom":[[1,1,1],[1,-1,-1],[-1,1,-1],[-1,-1,1]],"cutoffAngstrom":3,"modeCount":6,"springScale":1,"relativeMasses":[1,1,1,1]}},{"id":"mass-anm-tetrahedron-uniform4-full","input":{"name":"mass-anm-tetrahedron-uniform4-full","coordinatesAngstrom":[[1,1,1],[1,-1,-1],[-1,1,-1],[-1,-1,1]],"cutoffAngstrom":3,"modeCount":6,"springScale":1,"relativeMasses":[4,4,4,4]}},{"id":"mass-anm-tetrahedron-heavy-apex-full","input":{"name":"mass-anm-tetrahedron-heavy-apex-full","coordinatesAngstrom":[[1,1,1],[1,-1,-1],[-1,1,-1],[-1,-1,1]],"cutoffAngstrom":3,"modeCount":6,"springScale":1,"relativeMasses":[4,1,1,1]}},{"id":"mass-anm-tetrahedron-heavy-apex-lowest-pair","input":{"name":"mass-anm-tetrahedron-heavy-apex-lowest-pair","coordinatesAngstrom":[[1,1,1],[1,-1,-1],[-1,1,-1],[-1,-1,1]],"cutoffAngstrom":3,"modeCount":2,"springScale":1,"relativeMasses":[4,1,1,1]}},{"id":"mass-anm-tetrahedron-heavy-apex-spring4","input":{"name":"mass-anm-tetrahedron-heavy-apex-spring4","coordinatesAngstrom":[[1,1,1],[1,-1,-1],[-1,1,-1],[-1,-1,1]],"cutoffAngstrom":3,"modeCount":6,"springScale":4,"relativeMasses":[4,1,1,1]}}];
test('script list exposes one hundred eight curated inputs while preserving every prior input', () => {
  assert.equal(massWeightedAnmExamples.length, 5);
  for (const item of massWeightedAnmExamples) assert.deepEqual(Object.keys(item.input), ['name','coordinatesAngstrom','cutoffAngstrom','modeCount','springScale','relativeMasses']);
  const routes = new Map(publicSolverList().map(entry => [entry.id, entry]));
  const expected = [
    ['qft-rhf-sto3g', qftVariety.cases],
    ['openchemlib-mmff94', [openChemLibParallelExample, ...openChemLibVariety.cases]],
    ['huckel-pi', [...huckel.cases.filter(item => ['benzene-c6-cycle', 'open-c6-zigzag-chain'].includes(item.input.name)), ...huckelFused.cases]],
    ['first-party-gnm', gnm.cases.filter(item => ['cube-edges-cutoff-4-1', 'cube-distance-1-or-2-cutoff-5-5'].includes(item.input.name))],
    ['first-party-anm', [...anm.positiveCases, ...massWeightedAnmExamples]],
    ['first-party-distance-geometry', distance.positiveCases],
    ['first-party-proper-superposition', [...properSuperposition.cases, ...weightedProperSuperposition.cases]],
    ['first-party-mass-inertia', massInertia.cases],
    ['openmm-lj-pair', [...openmmLJ.cases, ...openmmHarmonicBond.cases, ...openmmHarmonicAngle.cases]],
    ['lammps-lj-pair', [...lammpsLJ.cases, ...harmonicInputs, ...harmonicDihedralInputs]],
    ['first-party-point-charge-coulomb', [...pointCharge.cases, ...coulombProbes.cases]],
    ['first-party-debye-point-scattering', [...debye.cases.map(item => ({ id: item.input.name, input: item.input })), ...debyeQ.cases.map(item => ({ id: item.id, input: item.input })), debyeTetrahedron]],
    ['first-party-pair-distance-histogram', pairHistogramChooserCases.map(item => ({ id: item.id, input: item.input }))],
    ['first-party-sphere-union-area', sphereUnionChooserCases],
    ['first-party-coulomb-matrix-spectrum', coulombMatrixSpectrumChooserCases],
    ['first-party-signed-torsion-geometry', signedTorsion.cases],
    ['first-party-morse-bond-graph', morse.cases],
    ['first-party-graph-automorphism', graphAutomorphism.cases],
    ['nmajs-gnm', nmajsVariety.cases],
    ['molstar-tmalign', [molstarTMAlignExample]],
  ];
  assert.deepEqual([rigidRotor.cases.length, cellGeometry.cases.length, fractionalPhaseSum.cases.length], [3, 3, 5],
    'the three skipped prototypes retain their frozen source-only mathematical fixtures');
  let count = 0;
  for (const [routeId, cases] of expected) {
    const route = routes.get(routeId);
    assert.ok(route, `route ${routeId} is registered`);
    assert.equal(route.examples.length, cases.length);
    for (const fixtureCase of cases) {
      const exampleId = fixtureCase.id ?? fixtureCase.input.name;
      const listed = route.examples.find(item => item.id === exampleId);
      assert.ok(listed, `${routeId} lists ${exampleId}`);
      assert.deepEqual(listed.input, fixtureCase.input);
      count++;
    }
  }
  assert.equal(count, 109);
  assert.equal(routes.get('molstar-tmalign').examples.length, 1);
  assert.equal(routes.get('molstar-tmalign').examples[0].id, '1crn-ca-rigid-z90-translation');
  assert.equal(routes.get('molstar-tmalign').examples[0].input.referenceCoordinatesAngstrom.length, 46);
  assert.equal(routes.get('molstar-tmalign').examples[0].input.movingCoordinatesAngstrom.length, 46);
  assert.equal(routes.has('rdkitjs-structural-descriptors'), false, 'the notice-held RDKit candidate is not a curated active route');
  for (const id of ['first-party-linear-rigid-rotor', 'first-party-cell-reciprocal-plane-geometry', 'first-party-fractional-phase-sum']) {
    assert.equal(routes.has(id), false, `${id} has no active public curated route`);
    assert.equal(catalogue.candidates.find(candidate => candidate.id === id)?.implementationStatus, 'skipped');
    assert.equal(getCuratedExample(id, 'any-example'), null);
  }
  const allListed = publicSolverList().flatMap(route => route.examples.map(item => `${route.id}:${item.id}`)).sort();
  assert.deepEqual(allListed, [
    'qft-rhf-sto3g:qft-ammonia-pyramidal-single-point', 'qft-rhf-sto3g:qft-methane-tetrahedral-single-point', 'qft-rhf-sto3g:qft-water-bent-single-point',
    'openchemlib-mmff94:ocl-two-captured-water', 'openchemlib-mmff94:ocl-methane', 'openchemlib-mmff94:ocl-ethane',
    'openchemlib-mmff94:ocl-cyclopropane', 'openchemlib-mmff94:ocl-benzene',
    'openchemlib-mmff94:ocl-aniline-mmff94s', 'openchemlib-mmff94:ocl-aniline-mmff94s-plus',
    'first-party-anm:anm-tetrahedron-full-gamma1', 'first-party-anm:anm-tetrahedron-full-gamma2',
    ...massWeightedAnmExamples.map(item => `first-party-anm:${item.id}`),
    'first-party-gnm:cube-distance-1-or-2-cutoff-5-5', 'first-party-gnm:cube-edges-cutoff-4-1',
    'first-party-distance-geometry:regular-tetrahedron', 'first-party-distance-geometry:planar-square',
    'first-party-distance-geometry:collinear-three', 'first-party-distance-geometry:regular-tetrahedron-scale2',
    'first-party-proper-superposition:tetra-proper-rotation-translation', 'first-party-proper-superposition:tetra-scale-fixed-at-one',
    'first-party-proper-superposition:anisotropic-tetra-reflection-proper-only', 'first-party-proper-superposition:planar-noncollinear-triangle',
    ...weightedProperSuperposition.cases.map(item => `first-party-proper-superposition:${item.id}`),
    'huckel-pi:benzene-c6-cycle', 'huckel-pi:open-c6-zigzag-chain',
    'huckel-pi:fused-six-six-c10', 'huckel-pi:fused-five-seven-c10',
    'first-party-mass-inertia:anisotropic-tetra-equal-mass', 'first-party-mass-inertia:anisotropic-tetra-double-mass',
    'first-party-mass-inertia:unequal-diatomic-linear', 'first-party-mass-inertia:isotropic-tetra-degenerate',
    'first-party-mass-inertia:anisotropic-tetra-oblique-rotated', 'first-party-mass-inertia:coincident-positive-mass-sites',
    'first-party-morse-bond-graph:morse-equilibrium-pair',
    'first-party-morse-bond-graph:morse-stretched-pair',
    'first-party-morse-bond-graph:morse-compressed-pair',
    'first-party-morse-bond-graph:morse-three-four-five-triangle',
    'openmm-lj-pair:angle-compressed-sixty', 'openmm-lj-pair:angle-equilibrium-right', 'openmm-lj-pair:angle-stiffness-doubled-sixty', 'openmm-lj-pair:angle-widened-sixty',
    'openmm-lj-pair:bond-compressed', 'openmm-lj-pair:bond-equilibrium', 'openmm-lj-pair:bond-stiffness-doubled', 'openmm-lj-pair:bond-stretched',
    'openmm-lj-pair:lj-attractive-reference', 'openmm-lj-pair:lj-zero-energy-repulsive-force',
    'openmm-lj-pair:lj-attractive-tail-double-epsilon', 'openmm-lj-pair:lj-repulsive-short-range',
    'lammps-lj-pair:baseline', 'lammps-lj-pair:epsilon-half', 'lammps-lj-pair:sigma-three-quarters', 'lammps-lj-pair:scaled-distance-equals-sigma',
    'first-party-point-charge-coulomb:repulsive-pair-3-4-5', 'first-party-point-charge-coulomb:attractive-pair-3-4-5',
    'first-party-point-charge-coulomb:mixed-charge-triangle', 'first-party-point-charge-coulomb:oblique-scaled-triangle',
    ...coulombProbes.cases.map(item => `first-party-point-charge-coulomb:${item.id}`),
    'first-party-debye-point-scattering:equal_pair_3_4_5', 'first-party-debye-point-scattering:signed_pair_zero_forward',
    'first-party-debye-point-scattering:signed_triangle_3_4_5', 'first-party-debye-point-scattering:rotated_scaled_translated_weight_scaled_triangle',
    'first-party-debye-point-scattering:debye-equal-line-triplet-q-response', 'first-party-debye-point-scattering:debye-equal-tetrahedron-decomposition',
    'first-party-debye-point-scattering:debye-signed-line-triplet-q-response',
    ...pairHistogram.cases.map(item => `first-party-pair-distance-histogram:${item.id}`),
    'first-party-signed-torsion-geometry:torsion-zero', 'first-party-signed-torsion-geometry:torsion-positive-quarter-turn',
    'first-party-signed-torsion-geometry:torsion-negative-quarter-turn', 'first-party-signed-torsion-geometry:torsion-positive-half-turn',
    'first-party-signed-torsion-geometry:torsion-atan2-four-three', 'first-party-signed-torsion-geometry:torsion-two-queries-rigid-transform',
    'lammps-lj-pair:harmonic-angle-right-angle', 'lammps-lj-pair:harmonic-bond-baseline',
    'lammps-lj-pair:harmonic-bond-force-constant-scale', 'lammps-lj-pair:harmonic-combined-bond-and-angle',
    'lammps-lj-pair:dihedral-cis-plus-n1',
    'lammps-lj-pair:dihedral-trans-plus-n1',
    'lammps-lj-pair:dihedral-orthogonal-minus-n2',
    'lammps-lj-pair:dihedral-orthogonal-plus-n0',
    'lammps-lj-pair:dihedral-cis-minus-n0',
    'lammps-lj-pair:dihedral-two-components-mixed-bond',
    'molstar-tmalign:1crn-ca-rigid-z90-translation',
    'nmajs-gnm:nmajs-gnm-four-node-path', 'nmajs-gnm:nmajs-gnm-three-leaf-star', 'nmajs-gnm:nmajs-gnm-two-node-pair',
    'first-party-graph-automorphism:path3-uncolored', 'first-party-graph-automorphism:triangle-uncolored',
    'first-party-graph-automorphism:cycle4-uncolored', 'first-party-graph-automorphism:cycle4-alternating-classes',
    'first-party-sphere-union-area:disjoint-spheres', 'first-party-sphere-union-area:equal-partial-overlap-x-axis',
    'first-party-sphere-union-area:unequal-concentric-containment',
    'first-party-coulomb-matrix-spectrum:homonuclear-hydrogen-pair',
    'first-party-coulomb-matrix-spectrum:equilateral-hydrogen-trimer-degenerate-spectrum',
  ].sort(), 'only active public routes contribute to the curated input list; held prototype fixtures remain source-only');
  const qftRoute = routes.get('qft-rhf-sto3g');
  assert.deepEqual(qftRoute.inputExample, { xyzText: '2\nH2 at 0.735 angstrom\nH 0.000000 0.000000 0.000000\nH 0.735000 0.000000 0.000000', charge: 0, multiplicity: 1, basis: 'STO-3G' });
  assert.deepEqual(qftRoute.examples.map(item => item.id), qftVariety.cases.map(item => item.id));
  assert.deepEqual(qftRoute.examples.map(item => item.input), qftVariety.cases.map(item => item.input));
  for (const item of [...qftVariety.cases, ...qftVariety.metamorphicControls]) {
    const normalized = normalizeQftRHFInput(item.input);
    assert.equal(normalized.atomCount, item.atomCount, `${item.id} atom count`);
    assert.equal(normalized.electronCount, item.electronCount, `${item.id} electron count`);
    assert.deepEqual(normalized.xyzText.split('\n').slice(2).map(line => line.trim().split(/\s+/u)[0]), item.elements, `${item.id} element order`);
    assert.equal(normalized.xyzText, item.input.xyzText, `${item.id} supplied geometry`);
    assert.equal(item.input.charge, 0); assert.equal(item.input.multiplicity, 1); assert.equal(item.input.basis, 'STO-3G');
  }
  assert.equal(qftVariety.cases.some(item => Object.hasOwn(item, 'expectedEnergyHartree')), false);
  assert.deepEqual(routes.get('openchemlib-mmff94').inputExample, { smiles: 'CCO', maxIterations: 1000 });
  assert.deepEqual(routes.get('nmajs-gnm').inputExample, { name: 'three-node-path', coordinatesAngstrom: [[0, 0, 0], [3.8, 0, 0], [7.6, 0, 0]], cutoffAngstrom: 4.1, modeCount: 2 });
  assert.deepEqual(routes.get('nmajs-gnm').examples.map(item => item.id), nmajsVariety.cases.map(item => item.id));
  assert.deepEqual(routes.get('nmajs-gnm').examples.map(item => item.input), nmajsVariety.cases.map(item => item.input));
  assert.deepEqual(routes.get('openchemlib-mmff94').examples.map(item => item.id), [openChemLibParallelExample, ...openChemLibVariety.cases].map(item => item.id));
  assert.deepEqual(routes.get('openchemlib-mmff94').examples.map(item => item.input), [openChemLibParallelExample, ...openChemLibVariety.cases].map(item => item.input));
  assert.deepEqual(routes.get('huckel-pi').inputExample, routes.get('huckel-pi').examples[0].input);
  assert.deepEqual(routes.get('first-party-gnm').inputExample, routes.get('first-party-gnm').examples[0].input);
  assert.deepEqual(routes.get('first-party-anm').inputExample, routes.get('first-party-anm').examples[0].input);
  assert.deepEqual(routes.get('first-party-distance-geometry').inputExample, routes.get('first-party-distance-geometry').examples[0].input);
  assert.deepEqual(routes.get('first-party-proper-superposition').inputExample, routes.get('first-party-proper-superposition').examples[0].input);
  const properRoute = routes.get('first-party-proper-superposition');
  assert.equal(properRoute.examples.length, 8);
  assert.deepEqual(properRoute.examples.slice(4).map(item => item.id), weightedProperSuperposition.cases.map(item => item.id));
  for (const [index, item] of weightedProperSuperposition.cases.entries()) { assert.deepEqual(properRoute.examples[index + 4].input, item.input); assert.deepEqual(Object.keys(item.input).sort(), ['name','relativeWeights','siteLabels','sourceCoordinatesAngstrom','targetCoordinatesAngstrom']); }
  assert.deepEqual(routes.get('first-party-mass-inertia').inputExample, routes.get('first-party-mass-inertia').examples[0].input);
  assert.deepEqual(routes.get('openmm-lj-pair').inputExample, routes.get('openmm-lj-pair').examples[0].input);
  assert.equal(routes.get('openmm-lj-pair').examples.length, 12);
  assert.deepEqual(routes.get('openmm-lj-pair').examples.slice(8).map(item => item.id), openmmHarmonicAngle.cases.map(item => item.id));
  for (const item of openmmHarmonicAngle.cases) {
    const listed = routes.get('openmm-lj-pair').examples.find(example => example.id === item.id);
    assert.deepEqual(Object.keys(listed.input).sort(), ['angleDegrees', 'armLengthAngstrom', 'equilibriumAngleDegrees', 'forceConstantKjMolRad2', 'mode']);
    assert.deepEqual(listed.input, item.input);
    assert.equal(item.input.mode, 'harmonic-angle');
  }
  for (const item of openmmHarmonicBond.cases) {
    assert.deepEqual(Object.keys(routes.get('openmm-lj-pair').examples.find(example => example.id === item.id).input).sort(),
      ['equilibriumDistanceNm', 'forceConstantKjMolNm2', 'mode', 'separationAngstrom']);
    assert.equal(item.input.mode, 'harmonic-bond');
  }
  assert.deepEqual(routes.get('lammps-lj-pair').inputExample, routes.get('lammps-lj-pair').examples[0].input);
  assert.equal(harmonicValence.cases.length, 4, 'bond/angle reference inputs are supplied explicitly and expected values remain separate');
  assert.deepEqual(harmonicDihedralInputs.map(item => routes.get('lammps-lj-pair').examples.find(example => example.id === item.id)?.input), harmonicDihedralInputs.map(item => item.input));
  for (const item of harmonicDihedralInputs) assert.deepEqual(Object.keys(item.input).sort(), ['angles','bonds','coordinatesReduced','dihedrals','name','siteLabels']);
  assert.deepEqual(routes.get('first-party-point-charge-coulomb').inputExample, routes.get('first-party-point-charge-coulomb').examples[0].input);
  assert.deepEqual(Object.keys(routes.get('first-party-point-charge-coulomb').inputExample).sort(), ['chargesReduced', 'coordinatesReduced', 'name', 'siteLabels']);
  for (const item of coulombProbes.cases) assert.deepEqual(routes.get('first-party-point-charge-coulomb').examples.find(example => example.id === item.id)?.input, item.input);
  assert.deepEqual(routes.get('first-party-debye-point-scattering').inputExample, routes.get('first-party-debye-point-scattering').examples[0].input);
  assert.deepEqual(routes.get('first-party-debye-point-scattering').examples.slice(4, 6).map(item => item.id), debyeQ.cases.map(item => item.id));
  assert.deepEqual(routes.get('first-party-debye-point-scattering').examples.slice(4, 6).map(item => item.input), debyeQ.cases.map(item => item.input));
  assert.deepEqual(routes.get('first-party-debye-point-scattering').examples.slice(4, 6).map(item => item.label), debyeQ.cases.map(item => item.label));
  assert.deepEqual(routes.get('first-party-debye-point-scattering').examples.map(item => item.id), [...debye.cases.map(item => item.input.name), ...debyeQ.cases.map(item => item.id), debyeTetrahedron.id]);
  assert.deepEqual(routes.get('first-party-debye-point-scattering').examples.map(item => item.input), [...debye.cases.map(item => item.input), ...debyeQ.cases.map(item => item.input), debyeTetrahedron.input]);
  assert.deepEqual(routes.get('first-party-debye-point-scattering').examples[6], debyeTetrahedron);
  assert.ok(routes.get('first-party-debye-point-scattering').examples.slice(4).every(item => Object.keys(item).sort().join(',') === 'id,input,label'), 'q/tetrahedron chooser entries expose no reference values');
  const pairHistogramRoute = routes.get('first-party-pair-distance-histogram');
  assert.deepEqual(pairHistogramRoute.inputExample, pairHistogram.cases[0].input);
  assert.deepEqual(pairHistogramRoute.examples.map(item => item.id), pairHistogram.cases.map(item => item.id));
  assert.deepEqual(pairHistogramRoute.examples.map(item => item.input), pairHistogramChooserCases.map(item => item.input));
  assert.ok(pairHistogramRoute.examples.every(item => Object.keys(item).sort().join(',') === 'id,input,label'),
    'histogram chooser entries expose caller inputs, not expected counts');
  const sphereUnionRoute = routes.get('first-party-sphere-union-area');
  assert.deepEqual(sphereUnionRoute.inputExample, { name: 'Single sphere', coordinatesAngstrom: [[0,0,0]], siteLabels: ['A'], sphereRadiiAngstrom: [1] });
  assert.deepEqual(sphereUnionRoute.examples.map(item => item.id), sphereUnionChooserCases.map(item => item.id));
  assert.deepEqual(sphereUnionRoute.examples.map(item => item.input), sphereUnionChooserCases.map(item => item.input));
  assert.ok(sphereUnionRoute.examples.every(item => Object.keys(item).sort().join(',') === 'id,input,label'),
    'sphere chooser entries expose caller inputs, not expected reference values');
  const coulombMatrixSpectrumRoute = routes.get('first-party-coulomb-matrix-spectrum');
  assert.deepEqual(coulombMatrixSpectrumRoute.inputExample, coulombMatrixSpectrum.cases[0].input);
  assert.deepEqual(coulombMatrixSpectrumRoute.examples.map(item => item.id), coulombMatrixSpectrumChooserCases.map(item => item.id));
  assert.deepEqual(coulombMatrixSpectrumRoute.examples.map(item => item.input), coulombMatrixSpectrumChooserCases.map(item => item.input));
  assert.ok(coulombMatrixSpectrumRoute.examples.every(item => Object.keys(item).sort().join(',') === 'id,input,label'),
    'Coulomb-spectrum chooser entries expose caller inputs, not expected reference values');
  assert.deepEqual(routes.get('first-party-signed-torsion-geometry').inputExample, routes.get('first-party-signed-torsion-geometry').examples[0].input);
  const morseRoute = routes.get('first-party-morse-bond-graph');
  assert.equal(morseRoute.examples.length, 4);
  assert.deepEqual(morseRoute.examples.map(item => item.id), morse.cases.map(item => item.id));
  assert.deepEqual(morseRoute.examples.map(item => item.input), morse.cases.map(item => item.input));
  assert.deepEqual(morseRoute.inputExample, morse.cases[3].input, 'default is the frozen triangle input');
  assert.deepEqual(Object.keys(morseRoute.inputExample).sort(), [
    'bonds', 'coordinatesAngstrom', 'dissociationEnergyKjMol', 'equilibriumDistanceAngstrom',
    'name', 'rangeInverseAngstrom', 'siteLabels',
  ]);
  assert.ok(morseRoute.examples.every(item => Object.keys(item).sort().join(',') === 'id,input,label'),
    'the chooser exposes inputs and labels, never frozen reference outputs');
  assert.deepEqual(getCuratedExample('first-party-morse-bond-graph', 'morse-three-four-five-triangle').input, morse.cases[3].input);
  const graphRoute = routes.get('first-party-graph-automorphism');
  assert.equal(graphRoute.examples.length, 4);
  assert.deepEqual(graphRoute.examples.map(item => item.id), graphAutomorphism.cases.map(item => item.id));
  assert.deepEqual(graphRoute.examples.map(item => item.label), graphAutomorphism.cases.map(item => item.chooserLabel));
  assert.deepEqual(graphRoute.examples.map(item => item.input), graphAutomorphism.cases.map(item => item.input));
  assert.deepEqual(graphRoute.inputExample, graphAutomorphism.cases[2].input, 'default is the uncolored four-cycle');
  assert.equal(graphAutomorphism.counts.metricsPerActorPerPhase, 62);
  assert.equal(graphAutomorphism.counts.coordinateComponentsPerActorPerPhase, 42);
  assert.equal(graphAutomorphism.counts.combinedComparisonsPerActorPerPhase, 104);
  assert.deepEqual(graphAutomorphism.counts, {
    cases: 4, metricsPerActorPerPhase: 62, coordinateComponentsPerActorPerPhase: 42,
    combinedComparisonsPerActorPerPhase: 104, conditionalBothActorsBothPhases: 416, rawBrowserObservations: 0,
  });
  const graphCountKeys = ['metricsPerActorPerPhase', 'coordinateComponentsPerActorPerPhase',
    'combinedComparisonsPerActorPerPhase', 'conditionalBothActorsBothPhases'];
  const verifyCountAssertionFragment = source => {
    const rows = source.match(/^\s*assert\.equal\(firstPartyGraphAutomorphismFixture\.counts\.(?:metricsPerActorPerPhase|coordinateComponentsPerActorPerPhase|combinedComparisonsPerActorPerPhase|conditionalBothActorsBothPhases),\s*\d+\);\s*$/gmu) ?? [];
    assert.equal(rows.length, graphCountKeys.length, 'source gate reads each exact frozen per-actor/per-phase field');
    runInNewContext(['const firstPartyGraphAutomorphismFixture = JSON.parse(fixtureText);', ...rows].join('\n'),
      { assert, fixtureText: JSON.stringify(graphAutomorphism) }, { timeout: 200 });
  };
  verifyCountAssertionFragment(graphSiteBuilderSource);
  verifyCountAssertionFragment(graphBrowserCheckerSource);
  const gateStart = graphSiteBuilderSource.indexOf('firstPartyGraphAutomorphismSourceGate: {');
  const gateEnd = graphSiteBuilderSource.indexOf('openChemLibVarietySourceGate: {', gateStart);
  assert.ok(gateStart >= 0 && gateEnd > gateStart, 'builder source-gate object remains bounded');
  const graphGateEntry = graphSiteBuilderSource.slice(gateStart, gateEnd).trim().replace(/,\s*$/u, '');
  const graphGateJson = runInNewContext(
    'const firstPartyGraphAutomorphismFixture = JSON.parse(fixtureText);' +
      'const firstPartyGraphAutomorphismFixturePath = "tests/fixtures/first-party-graph-automorphism-reference.json";' +
      'const firstPartyGraphAutomorphismFixtureBytes = { length: 19764 };' +
      'const firstPartyGraphAutomorphismFixtureSha256 = "55389de6eb09f46cb69e0a7935070266512f31ad364b904855a7dbc47c6c7291";' +
      'JSON.stringify(({' + graphGateEntry + '}))',
    { fixtureText: JSON.stringify(graphAutomorphism) }, { timeout: 200 });
  const graphGate = JSON.parse(graphGateJson).firstPartyGraphAutomorphismSourceGate;
  assert.deepEqual({
    sourceOnly: graphGate.sourceOnly, path: graphGate.path, bytes: graphGate.bytes, sha256: graphGate.sha256,
    caseIds: graphGate.caseIds, metricValuesPerActorPhase: graphGate.metricValuesPerActorPhase,
    coordinateComponentsPerActorPhase: graphGate.coordinateComponentsPerActorPhase,
    combinedComparisonsPerActorPhase: graphGate.combinedComparisonsPerActorPhase,
    conditionalBothActorsBothPhases: graphGate.conditionalBothActorsBothPhases, rawBrowserObservations: graphGate.rawBrowserObservations,
  }, {
    sourceOnly: true, path: 'tests/fixtures/first-party-graph-automorphism-reference.json', bytes: 19764,
    sha256: '55389de6eb09f46cb69e0a7935070266512f31ad364b904855a7dbc47c6c7291',
    caseIds: graphAutomorphism.cases.map(item => item.id), metricValuesPerActorPhase: 62,
    coordinateComponentsPerActorPhase: 42, combinedComparisonsPerActorPhase: 104,
    conditionalBothActorsBothPhases: 416, rawBrowserObservations: 0,
  });

  assert.equal(properOblique.state, 'supplemental exact analytic development reference frozen before root target inspection or execution');
  assert.equal(properOblique.RMSD, 0, 'oblique fixture is a script-only supplement, not a fifth chooser example');
  routes.get('huckel-pi').examples[0].input.coordinatesAngstrom[0][0] = 999;
  assert.equal(publicSolverList().find(entry => entry.id === 'huckel-pi').examples[0].input.coordinatesAngstrom[0][0], 1.4,
    'mutating script-list output must not change the registry example');
  routes.get('first-party-signed-torsion-geometry').examples[0].input.torsions[0][0] = 3;
  assert.equal(publicSolverList().find(entry => entry.id === 'first-party-signed-torsion-geometry').examples[0].input.torsions[0][0], 0,
    'signed torsion example inputs returned to scripts are fresh copies');
});

test('getCuratedExample returns fresh input copies and rejects unknown IDs', () => {
  const first = getCuratedExample('first-party-gnm', 'cube-distance-1-or-2-cutoff-5-5');
  assert.equal(first.label, 'Cube · 24 contacts (5.5 Å cutoff)');
  first.input.coordinatesAngstrom[0][0] = 999;
  first.input.cutoffAngstrom = 99;
  const second = getCuratedExample('first-party-gnm', 'cube-distance-1-or-2-cutoff-5-5');
  assert.equal(second.input.coordinatesAngstrom[0][0], -2.711136697446);
  assert.equal(second.input.cutoffAngstrom, 5.5);
  assert.equal(getCuratedExample('unknown-route', 'benzene-c6-cycle'), null);
  assert.equal(getCuratedExample('huckel-pi', 'not-curated'), null);
});


test('QFT variety fixture contains only bounded supplied geometries without invented molecule energies', () => {
  assert.deepEqual(qftVariety.cases.map(item => [item.id, item.formula, item.elements, item.atomCount, item.electronCount]), [
    ['qft-water-bent-single-point', 'H2O', ['O', 'H', 'H'], 3, 10],
    ['qft-methane-tetrahedral-single-point', 'CH4', ['C', 'H', 'H', 'H', 'H'], 5, 10],
    ['qft-ammonia-pyramidal-single-point', 'NH3', ['N', 'H', 'H', 'H'], 4, 10],
  ]);
  assert.equal(qftVariety.metamorphicControls.length, 2);
  for (const item of [...qftVariety.cases, ...qftVariety.metamorphicControls]) {
    const normalized = normalizeQftRHFInput(item.input);
    assert.equal(normalized.atomCount, item.atomCount);
    assert.equal(normalized.electronCount, item.electronCount);
    assert.deepEqual(normalized.xyzText.split('\n').slice(2).map(line => line.trim().split(/\s+/u)[0]), item.elements);
    assert.equal(normalized.xyzText, item.input.xyzText);
  }
  assert.equal(qftVariety.oracles.metamorphicTotalEnergyToleranceHartree, 2e-5);
  assert.match(qftVariety.oracles.toleranceMeaning, /not an independent absolute-energy oracle/u);
  assert.equal(qftVariety.oracles.energyDecompositionAbsoluteHartree, 1e-8);
  assert.equal(Object.hasOwn(qftVariety.cases[0], 'expectedEnergyHartree'), false);
  assert.equal(Object.hasOwn(qftVariety.cases[1], 'expectedEnergyHartree'), false);
  assert.equal(Object.hasOwn(qftVariety.cases[2], 'expectedEnergyHartree'), false);
});
