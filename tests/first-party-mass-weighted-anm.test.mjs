import test from 'node:test';
import assert from 'node:assert/strict';
import { validateSolverResult } from '../dataviewer/solvers/adapter-contract.mjs';
import { validateFirstPartyMassWeightedANMInput, massWeightedANMOutputContract as OUTPUT } from '../dataviewer/solvers/adapters/first-party-mass-weighted-anm-contract.mjs';
import { calculateFirstPartyMassWeightedANM } from '../dataviewer/solvers/adapters/first-party-mass-weighted-anm-core.mjs';
import { createFirstPartyMassWeightedANMAdapterForTest, validateFirstPartyMassWeightedANMReply } from '../dataviewer/solvers/adapters/first-party-mass-weighted-anm-adapter.mjs';
import { createFirstPartyANMDispatcherForTest } from '../dataviewer/solvers/adapters/first-party-anm-dispatcher.mjs';

// Frozen literal inputs/results from the separately generated and root-audited
// exact edge-Gram reference. No target calculation produced these constants.
// generated-reference.json SHA256:19494be4185ab7532f6e03e45831703ff7c0a65c2c8a378f9ab5ebc7273b2fa1
const REFERENCES = [
  {
    "input": {
      "name": "mass-anm-tetrahedron-unit-full",
      "coordinatesAngstrom": [
        [
          1,
          1,
          1
        ],
        [
          1,
          -1,
          -1
        ],
        [
          -1,
          1,
          -1
        ],
        [
          -1,
          -1,
          1
        ]
      ],
      "cutoffAngstrom": 3,
      "modeCount": 6,
      "springScale": 1,
      "relativeMasses": [
        1,
        1,
        1,
        1
      ]
    },
    "expectedMetrics": [
      {
        "label": "Site count",
        "value": 4,
        "units": "supplied sites"
      },
      {
        "label": "Contact count",
        "value": 6,
        "units": "undirected spatial contacts"
      },
      {
        "label": "Rigid zero mode count",
        "value": 6,
        "units": "three translations and three rotations"
      },
      {
        "label": "Selected positive mode count",
        "value": 6,
        "units": "modes"
      },
      {
        "label": "Mass-weighted ANM positive eigenvalue 1",
        "value": 1.0,
        "units": "arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Mass-weighted ANM positive eigenvalue 2",
        "value": 1.0,
        "units": "arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Mass-weighted ANM positive eigenvalue 3",
        "value": 2.0,
        "units": "arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Mass-weighted ANM positive eigenvalue 4",
        "value": 2.0,
        "units": "arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Mass-weighted ANM positive eigenvalue 5",
        "value": 2.0,
        "units": "arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Mass-weighted ANM positive eigenvalue 6",
        "value": 4.0,
        "units": "arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Relative model angular-frequency factor 1",
        "value": 1.0,
        "units": "square root of arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Relative model angular-frequency factor 2",
        "value": 1.0,
        "units": "square root of arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Relative model angular-frequency factor 3",
        "value": 1.4142135623730951,
        "units": "square root of arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Relative model angular-frequency factor 4",
        "value": 1.4142135623730951,
        "units": "square root of arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Relative model angular-frequency factor 5",
        "value": 1.4142135623730951,
        "units": "square root of arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Relative model angular-frequency factor 6",
        "value": 2.0,
        "units": "square root of arbitrary spring-scale per relative-mass units"
      }
    ],
    "expectedNetwork": {
      "nodeCoordinatesAngstrom": [
        [
          1,
          1,
          1
        ],
        [
          1,
          -1,
          -1
        ],
        [
          -1,
          1,
          -1
        ],
        [
          -1,
          -1,
          1
        ]
      ],
      "nodeLabels": [
        "S1",
        "S2",
        "S3",
        "S4"
      ],
      "edges": [
        [
          0,
          1
        ],
        [
          0,
          2
        ],
        [
          0,
          3
        ],
        [
          1,
          2
        ],
        [
          1,
          3
        ],
        [
          2,
          3
        ]
      ],
      "nodeValues": null
    },
    "residualUpperBound": 4E-09
  },
  {
    "input": {
      "name": "mass-anm-tetrahedron-uniform4-full",
      "coordinatesAngstrom": [
        [
          1,
          1,
          1
        ],
        [
          1,
          -1,
          -1
        ],
        [
          -1,
          1,
          -1
        ],
        [
          -1,
          -1,
          1
        ]
      ],
      "cutoffAngstrom": 3,
      "modeCount": 6,
      "springScale": 1,
      "relativeMasses": [
        4,
        4,
        4,
        4
      ]
    },
    "expectedMetrics": [
      {
        "label": "Site count",
        "value": 4,
        "units": "supplied sites"
      },
      {
        "label": "Contact count",
        "value": 6,
        "units": "undirected spatial contacts"
      },
      {
        "label": "Rigid zero mode count",
        "value": 6,
        "units": "three translations and three rotations"
      },
      {
        "label": "Selected positive mode count",
        "value": 6,
        "units": "modes"
      },
      {
        "label": "Mass-weighted ANM positive eigenvalue 1",
        "value": 0.25,
        "units": "arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Mass-weighted ANM positive eigenvalue 2",
        "value": 0.25,
        "units": "arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Mass-weighted ANM positive eigenvalue 3",
        "value": 0.5,
        "units": "arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Mass-weighted ANM positive eigenvalue 4",
        "value": 0.5,
        "units": "arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Mass-weighted ANM positive eigenvalue 5",
        "value": 0.5,
        "units": "arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Mass-weighted ANM positive eigenvalue 6",
        "value": 1.0,
        "units": "arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Relative model angular-frequency factor 1",
        "value": 0.5,
        "units": "square root of arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Relative model angular-frequency factor 2",
        "value": 0.5,
        "units": "square root of arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Relative model angular-frequency factor 3",
        "value": 0.7071067811865476,
        "units": "square root of arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Relative model angular-frequency factor 4",
        "value": 0.7071067811865476,
        "units": "square root of arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Relative model angular-frequency factor 5",
        "value": 0.7071067811865476,
        "units": "square root of arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Relative model angular-frequency factor 6",
        "value": 1.0,
        "units": "square root of arbitrary spring-scale per relative-mass units"
      }
    ],
    "expectedNetwork": {
      "nodeCoordinatesAngstrom": [
        [
          1,
          1,
          1
        ],
        [
          1,
          -1,
          -1
        ],
        [
          -1,
          1,
          -1
        ],
        [
          -1,
          -1,
          1
        ]
      ],
      "nodeLabels": [
        "S1",
        "S2",
        "S3",
        "S4"
      ],
      "edges": [
        [
          0,
          1
        ],
        [
          0,
          2
        ],
        [
          0,
          3
        ],
        [
          1,
          2
        ],
        [
          1,
          3
        ],
        [
          2,
          3
        ]
      ],
      "nodeValues": null
    },
    "residualUpperBound": 1E-09
  },
  {
    "input": {
      "name": "mass-anm-tetrahedron-heavy-apex-full",
      "coordinatesAngstrom": [
        [
          1,
          1,
          1
        ],
        [
          1,
          -1,
          -1
        ],
        [
          -1,
          1,
          -1
        ],
        [
          -1,
          -1,
          1
        ]
      ],
      "cutoffAngstrom": 3,
      "modeCount": 6,
      "springScale": 1,
      "relativeMasses": [
        4,
        1,
        1,
        1
      ]
    },
    "expectedMetrics": [
      {
        "label": "Site count",
        "value": 4,
        "units": "supplied sites"
      },
      {
        "label": "Contact count",
        "value": 6,
        "units": "undirected spatial contacts"
      },
      {
        "label": "Rigid zero mode count",
        "value": 6,
        "units": "three translations and three rotations"
      },
      {
        "label": "Selected positive mode count",
        "value": 6,
        "units": "modes"
      },
      {
        "label": "Mass-weighted ANM positive eigenvalue 1",
        "value": 0.7784997659176544,
        "units": "arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Mass-weighted ANM positive eigenvalue 2",
        "value": 0.7784997659176544,
        "units": "arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Mass-weighted ANM positive eigenvalue 3",
        "value": 1.0,
        "units": "arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Mass-weighted ANM positive eigenvalue 4",
        "value": 1.8465002340823458,
        "units": "arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Mass-weighted ANM positive eigenvalue 5",
        "value": 1.8465002340823458,
        "units": "arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Mass-weighted ANM positive eigenvalue 6",
        "value": 3.5,
        "units": "arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Relative model angular-frequency factor 1",
        "value": 0.8823263375405125,
        "units": "square root of arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Relative model angular-frequency factor 2",
        "value": 0.8823263375405125,
        "units": "square root of arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Relative model angular-frequency factor 3",
        "value": 1.0,
        "units": "square root of arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Relative model angular-frequency factor 4",
        "value": 1.3588599023013173,
        "units": "square root of arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Relative model angular-frequency factor 5",
        "value": 1.3588599023013173,
        "units": "square root of arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Relative model angular-frequency factor 6",
        "value": 1.8708286933869707,
        "units": "square root of arbitrary spring-scale per relative-mass units"
      }
    ],
    "expectedNetwork": {
      "nodeCoordinatesAngstrom": [
        [
          1,
          1,
          1
        ],
        [
          1,
          -1,
          -1
        ],
        [
          -1,
          1,
          -1
        ],
        [
          -1,
          -1,
          1
        ]
      ],
      "nodeLabels": [
        "S1",
        "S2",
        "S3",
        "S4"
      ],
      "edges": [
        [
          0,
          1
        ],
        [
          0,
          2
        ],
        [
          0,
          3
        ],
        [
          1,
          2
        ],
        [
          1,
          3
        ],
        [
          2,
          3
        ]
      ],
      "nodeValues": null
    },
    "residualUpperBound": 4E-09
  },
  {
    "input": {
      "name": "mass-anm-tetrahedron-heavy-apex-lowest-pair",
      "coordinatesAngstrom": [
        [
          1,
          1,
          1
        ],
        [
          1,
          -1,
          -1
        ],
        [
          -1,
          1,
          -1
        ],
        [
          -1,
          -1,
          1
        ]
      ],
      "cutoffAngstrom": 3,
      "modeCount": 2,
      "springScale": 1,
      "relativeMasses": [
        4,
        1,
        1,
        1
      ]
    },
    "expectedMetrics": [
      {
        "label": "Site count",
        "value": 4,
        "units": "supplied sites"
      },
      {
        "label": "Contact count",
        "value": 6,
        "units": "undirected spatial contacts"
      },
      {
        "label": "Rigid zero mode count",
        "value": 6,
        "units": "three translations and three rotations"
      },
      {
        "label": "Selected positive mode count",
        "value": 2,
        "units": "modes"
      },
      {
        "label": "Mass-weighted ANM positive eigenvalue 1",
        "value": 0.7784997659176544,
        "units": "arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Mass-weighted ANM positive eigenvalue 2",
        "value": 0.7784997659176544,
        "units": "arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Relative model angular-frequency factor 1",
        "value": 0.8823263375405125,
        "units": "square root of arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Relative model angular-frequency factor 2",
        "value": 0.8823263375405125,
        "units": "square root of arbitrary spring-scale per relative-mass units"
      }
    ],
    "expectedNetwork": {
      "nodeCoordinatesAngstrom": [
        [
          1,
          1,
          1
        ],
        [
          1,
          -1,
          -1
        ],
        [
          -1,
          1,
          -1
        ],
        [
          -1,
          -1,
          1
        ]
      ],
      "nodeLabels": [
        "S1",
        "S2",
        "S3",
        "S4"
      ],
      "edges": [
        [
          0,
          1
        ],
        [
          0,
          2
        ],
        [
          0,
          3
        ],
        [
          1,
          2
        ],
        [
          1,
          3
        ],
        [
          2,
          3
        ]
      ],
      "nodeValues": null
    },
    "residualUpperBound": 4E-09
  },
  {
    "input": {
      "name": "mass-anm-tetrahedron-heavy-apex-spring4",
      "coordinatesAngstrom": [
        [
          1,
          1,
          1
        ],
        [
          1,
          -1,
          -1
        ],
        [
          -1,
          1,
          -1
        ],
        [
          -1,
          -1,
          1
        ]
      ],
      "cutoffAngstrom": 3,
      "modeCount": 6,
      "springScale": 4,
      "relativeMasses": [
        4,
        1,
        1,
        1
      ]
    },
    "expectedMetrics": [
      {
        "label": "Site count",
        "value": 4,
        "units": "supplied sites"
      },
      {
        "label": "Contact count",
        "value": 6,
        "units": "undirected spatial contacts"
      },
      {
        "label": "Rigid zero mode count",
        "value": 6,
        "units": "three translations and three rotations"
      },
      {
        "label": "Selected positive mode count",
        "value": 6,
        "units": "modes"
      },
      {
        "label": "Mass-weighted ANM positive eigenvalue 1",
        "value": 3.1139990636706174,
        "units": "arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Mass-weighted ANM positive eigenvalue 2",
        "value": 3.1139990636706174,
        "units": "arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Mass-weighted ANM positive eigenvalue 3",
        "value": 4.0,
        "units": "arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Mass-weighted ANM positive eigenvalue 4",
        "value": 7.386000936329383,
        "units": "arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Mass-weighted ANM positive eigenvalue 5",
        "value": 7.386000936329383,
        "units": "arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Mass-weighted ANM positive eigenvalue 6",
        "value": 14.0,
        "units": "arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Relative model angular-frequency factor 1",
        "value": 1.764652675081025,
        "units": "square root of arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Relative model angular-frequency factor 2",
        "value": 1.764652675081025,
        "units": "square root of arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Relative model angular-frequency factor 3",
        "value": 2.0,
        "units": "square root of arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Relative model angular-frequency factor 4",
        "value": 2.7177198046026345,
        "units": "square root of arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Relative model angular-frequency factor 5",
        "value": 2.7177198046026345,
        "units": "square root of arbitrary spring-scale per relative-mass units"
      },
      {
        "label": "Relative model angular-frequency factor 6",
        "value": 3.7416573867739413,
        "units": "square root of arbitrary spring-scale per relative-mass units"
      }
    ],
    "expectedNetwork": {
      "nodeCoordinatesAngstrom": [
        [
          1,
          1,
          1
        ],
        [
          1,
          -1,
          -1
        ],
        [
          -1,
          1,
          -1
        ],
        [
          -1,
          -1,
          1
        ]
      ],
      "nodeLabels": [
        "S1",
        "S2",
        "S3",
        "S4"
      ],
      "edges": [
        [
          0,
          1
        ],
        [
          0,
          2
        ],
        [
          0,
          3
        ],
        [
          1,
          2
        ],
        [
          1,
          3
        ],
        [
          2,
          3
        ]
      ],
      "nodeValues": null
    },
    "residualUpperBound": 1.6E-08
  }
];

const clone = value => structuredClone(value);
const inputFor = index => clone(REFERENCES[index].input);
const spectrum = result => result.metrics.filter(metric => metric.label.startsWith(OUTPUT.eigenvaluePrefix)).map(metric => metric.value);
const factors = result => result.metrics.filter(metric => metric.label.startsWith(OUTPUT.angularFrequencyPrefix)).map(metric => metric.value);

test('five mass-weighted cases match132 independent reference scalars with residuals separate', () => {
  let compared = 0, spectralScalars = 0, exactCounts = 0, coordinates = 0;
  for (const fixture of REFERENCES) {
    const result = validateSolverResult(calculateFirstPartyMassWeightedANM(clone(fixture.input)));
    assert.equal(result.metrics.length, fixture.expectedMetrics.length + 1);
    for (let index = 0; index < fixture.expectedMetrics.length; index += 1) {
      const actual = result.metrics[index], expected = fixture.expectedMetrics[index];
      assert.equal(actual.label, expected.label);
      assert.equal(actual.units, expected.units);
      if (index < 4) { assert.equal(actual.value, expected.value); exactCounts += 1; }
      else { assert.ok(Math.abs(actual.value - expected.value) <= 1e-9); spectralScalars += 1; }
      compared += 1;
    }
    assert.equal(result.structure, null);
    assert.deepEqual(result.network.nodeLabels, fixture.expectedNetwork.nodeLabels);
    assert.deepEqual(result.network.edges, fixture.expectedNetwork.edges);
    assert.equal(result.network.nodeValues, null);
    for (let site = 0; site < 4; site += 1) for (let axis = 0; axis < 3; axis += 1) {
      assert.ok(Math.abs(result.network.nodeCoordinatesAngstrom[site][axis] - fixture.expectedNetwork.nodeCoordinatesAngstrom[site][axis]) <= 1e-12);
      compared += 1; coordinates += 1;
    }
    const diagnostic = result.metrics.at(-1);
    assert.equal(diagnostic.label, OUTPUT.residualLabel);
    assert.equal(diagnostic.units, OUTPUT.residualUnits);
    assert.ok(Number.isFinite(diagnostic.value) && diagnostic.value >= 0 && diagnostic.value <= fixture.residualUpperBound);
    assert.match(result.provenance.limits, /No inferred chemistry/u);
    assert.match(result.provenance.angularFrequencyDefinition, /angular-frequency factor, not Hz/u);
  }
  assert.equal(compared, 132);
  assert.equal(spectralScalars, 52);
  assert.equal(exactCounts, 20);
  assert.equal(coordinates, 60);
});

test('rigid translation, rotation and consistent site/mass permutation preserve the unequal-mass spectrum', () => {
  const input = inputFor(2), baseline = calculateFirstPartyMassWeightedANM(input);
  const permutation = [3, 1, 0, 2];
  const variants = [
    { ...clone(input), coordinatesAngstrom: input.coordinatesAngstrom.map(([x, y, z]) => [x + 5, y - 7, z + 3]) },
    { ...clone(input), coordinatesAngstrom: input.coordinatesAngstrom.map(([x, y, z]) => [-y, x, z]) },
    { ...clone(input), coordinatesAngstrom: permutation.map(index => clone(input.coordinatesAngstrom[index])), relativeMasses: permutation.map(index => input.relativeMasses[index]) },
  ];
  for (const variant of variants) {
    const result = calculateFirstPartyMassWeightedANM(variant);
    spectrum(result).forEach((value, index) => assert.ok(Math.abs(value - spectrum(baseline)[index]) <= 1e-9));
    factors(result).forEach((value, index) => assert.ok(Math.abs(value - factors(baseline)[index]) <= 1e-9));
    assert.deepEqual(result.network.nodeCoordinatesAngstrom, variant.coordinatesAngstrom);
    assert.equal(result.network.nodeValues, null);
  }
});

test('validator snapshots and freezes the six own-data fields and accepts the stated new-mode bounds', () => {
  const input = inputFor(0), result = validateFirstPartyMassWeightedANMInput(input);
  assert.deepEqual(result, input);
  assert.ok(Object.isFrozen(result) && Object.isFrozen(result.coordinatesAngstrom) && Object.isFrozen(result.relativeMasses));
  assert.ok(result.coordinatesAngstrom.every(Object.isFrozen));
  input.coordinatesAngstrom[0][0] = 10; input.relativeMasses[0] = 16;
  assert.equal(result.coordinatesAngstrom[0][0], 1);
  assert.equal(result.relativeMasses[0], 1);
  const bounded = { ...inputFor(0), name: 'x'.repeat(48),
    coordinatesAngstrom: [...inputFor(0).coordinatesAngstrom, [20, 20, 20], [-20, 20, 20], [20, -20, 20], [20, 20, -20]],
    relativeMasses: [1, 16, 1, 16, 1, 16, 1, 16], modeCount: 18, springScale: 100, cutoffAngstrom: 100 };
  assert.deepEqual(validateFirstPartyMassWeightedANMInput(bounded), bounded);
});

test('validator rejects accessors, symbols, inherited values, sparse arrays and malformed domains without coercion', () => {
  const rejects = [];
  for (const mass of [0, -1, 0.5, 16.1, Infinity, NaN, '1', true, null]) {
    const input = inputFor(0); input.relativeMasses[0] = mass; rejects.push(input);
  }
  rejects.push({ ...inputFor(0), extra: true });
  rejects.push({ ...inputFor(0), relativeMasses: [1, 1, 1] });
  rejects.push({ ...inputFor(0), relativeMasses: new Float64Array([1, 1, 1, 1]) });
  rejects.push({ ...inputFor(0), springScale: 1e-5 }, { ...inputFor(0), cutoffAngstrom: 101 }, { ...inputFor(0), modeCount: 7 });
  const oversized = inputFor(0); oversized.coordinatesAngstrom[0][0] = 20.001; rejects.push(oversized);
  const nonfinite = inputFor(0); nonfinite.coordinatesAngstrom[0][0] = Infinity; rejects.push(nonfinite);
  const coincident = inputFor(0); coincident.coordinatesAngstrom[1] = clone(coincident.coordinatesAngstrom[0]); rejects.push(coincident);
  const inherited = Object.create({ relativeMasses: [1, 1, 1, 1] });
  Object.assign(inherited, inputFor(0)); delete inherited.relativeMasses; rejects.push(inherited);
  rejects.push(Object.assign(Object.create(null), inputFor(0)));
  const symbol = inputFor(0); symbol[Symbol('extra')] = 1; rejects.push(symbol);
  const sparse = inputFor(0); delete sparse.relativeMasses[1]; rejects.push(sparse);
  const extraArray = inputFor(0); extraArray.relativeMasses.extra = 1; rejects.push(extraArray);
  const inheritedArray = inputFor(0); Object.setPrototypeOf(inheritedArray.relativeMasses, Object.create(Array.prototype)); rejects.push(inheritedArray);
  let getterCalls = 0;
  const getter = inputFor(0); Object.defineProperty(getter, 'name', { enumerable: true, get() { getterCalls += 1; throw Error('must not execute'); } }); rejects.push(getter);
  const massGetter = inputFor(0); Object.defineProperty(massGetter.relativeMasses, '0', { enumerable: true, get() { getterCalls += 1; throw Error('must not execute'); } }); rejects.push(massGetter);
  const coordinateGetter = inputFor(0); Object.defineProperty(coordinateGetter.coordinatesAngstrom[0], '0', { enumerable: true, get() { getterCalls += 1; throw Error('must not execute'); } }); rejects.push(coordinateGetter);
  const jsonHook = inputFor(0); jsonHook.relativeMasses.toJSON = () => { getterCalls += 1; throw Error('must not execute'); }; rejects.push(jsonHook);
  const nonEnumerable = inputFor(0); Object.defineProperty(nonEnumerable, 'name', { value: nonEnumerable.name, enumerable: false }); rejects.push(nonEnumerable);
  for (const input of rejects) assert.throws(() => validateFirstPartyMassWeightedANMInput(input), error => error instanceof TypeError || error instanceof RangeError);
  assert.equal(getterCalls, 0);
});

test('disconnected, planar, connected-floppy and split-degeneracy models reject visibly', () => {
  assert.throws(() => calculateFirstPartyMassWeightedANM({ ...inputFor(0), cutoffAngstrom: 2 }), /connected/u);
  assert.throws(() => calculateFirstPartyMassWeightedANM({ ...inputFor(0), cutoffAngstrom: Math.sqrt(8) }), /connected/u);
  assert.throws(() => calculateFirstPartyMassWeightedANM({ ...inputFor(0), coordinatesAngstrom: [[-1, -1, 0], [1, -1, 0], [1, 1, 0], [-1, 1, 0]] }), /exactly 6 rigid zero modes/u);
  assert.throws(() => calculateFirstPartyMassWeightedANM({ ...inputFor(0), coordinatesAngstrom: [[0, 0, 0], [1, 0, 0], [2, 0, 0], [2, 1, 1]], cutoffAngstrom: 1.5 }), /exactly 6 rigid zero modes/u);
  assert.throws(() => calculateFirstPartyMassWeightedANM({ ...inputFor(2), modeCount: 1 }), /split a degenerate/u);
  assert.throws(() => calculateFirstPartyMassWeightedANM({ ...inputFor(2), modeCount: 4 }), /split a degenerate/u);
  assert.equal(calculateFirstPartyMassWeightedANM(inputFor(3)).metrics[3].value, 2);
});

test('dispatcher uses disjoint own-data schemas without changing requests or falling back after failure', async () => {
  const calls = [], options = { marker: true };
  const dispatcher = createFirstPartyANMDispatcherForTest({
    legacy(input, context) { calls.push(['legacy', input, context]); return Promise.resolve('old'); },
    massWeighted(input, context) { calls.push(['mass', input, context]); return Promise.resolve('new'); },
  });
  const mass = inputFor(0), legacy = clone(mass); delete legacy.relativeMasses;
  assert.equal(await dispatcher.run(legacy, options), 'old');
  assert.equal(await dispatcher.run(mass, options), 'new');
  assert.deepEqual(calls.map(call => call[0]), ['legacy', 'mass']);
  assert.equal(calls[0][1], legacy); assert.equal(calls[1][1], mass);
  assert.equal(calls[0][2], options); assert.equal(calls[1][2], options);
  await assert.rejects(dispatcher.run({ ...mass, extra: true }), /match exactly/u);
  let getterCalls = 0;
  const getter = clone(mass); Object.defineProperty(getter, 'relativeMasses', { enumerable: true, get() { getterCalls += 1; return [1, 1, 1, 1]; } });
  await assert.rejects(dispatcher.run(getter), /match exactly/u);
  assert.equal(getterCalls, 0); assert.equal(calls.length, 2);
  let oldCalls = 0;
  const failure = new Error('new-model rejection');
  const rejecting = createFirstPartyANMDispatcherForTest({ legacy() { oldCalls += 1; }, massWeighted() { return Promise.reject(failure); } });
  await assert.rejects(rejecting.run(mass), error => error === failure);
  assert.equal(oldCalls, 0);
});

function referenceReply(fixture = REFERENCES[0]) {
  const input = fixture.input;
  return { schema: 1, summary: 'Frozen mathematical fixture delivered by a mock worker; not a native observation.',
    metrics: [...fixture.expectedMetrics.map(metric => ({ ...metric })), { label: OUTPUT.residualLabel, value: 0, units: OUTPUT.residualUnits }],
    structure: null,
    network: { label: `Mass-weighted ANM supplied contact network - ${input.name}`, ...clone(fixture.expectedNetwork),
      nodeValueMeaning: OUTPUT.nodeValueMeaning, coordinatesMeaning: OUTPUT.coordinatesMeaning, edgeMeaning: OUTPUT.edgeMeaning },
    provenance: { engine: OUTPUT.engine, method: OUTPUT.method, massMeaning: OUTPUT.massMeaning,
      relativeMasses: input.relativeMasses.join(', '), springScale: input.springScale, cutoffAngstrom: input.cutoffAngstrom,
      selectedPositiveModeCount: input.modeCount, angularFrequencyDefinition: OUTPUT.angularFrequencyDefinition } };
}

function mockAdapter(respond, options = {}) {
  const workers = [];
  class MockWorker {
    constructor(url, configuration) { this.url = url; this.configuration = configuration; this.listeners = new Map(); this.terminated = false; this.terminationCount = 0; workers.push(this); }
    addEventListener(type, listener) { this.listeners.set(type, listener); }
    postMessage(message) { this.request = message; if (respond) queueMicrotask(() => respond(this, message)); }
    emit(type, payload) { this.listeners.get(type)?.(type === 'message' ? { data: payload } : payload); }
    terminate() { this.terminated = true; this.terminationCount += 1; }
  }
  return { adapter: createFirstPartyMassWeightedANMAdapterForTest({ WorkerClass: MockWorker, ...options }), workers };
}

test('mock module-worker success preserves exact request/reply semantics and terminates once settled', async () => {
  const { adapter, workers } = mockAdapter(worker => {
    worker.emit('message', { type: 'result', requestId: 99, result: referenceReply() });
    worker.emit('message', { type: 'result', requestId: 1, result: referenceReply() });
    worker.emit('message', { type: 'error', requestId: 1, message: 'late error' });
  });
  const result = await adapter.run(inputFor(0));
  assert.equal(result.schema, 1);
  assert.deepEqual(result.metrics.slice(0, -1), REFERENCES[0].expectedMetrics);
  assert.deepEqual(workers[0].request, { type: 'run', requestId: 1, input: REFERENCES[0].input });
  assert.equal(workers[0].configuration.type, 'module');
  assert.match(workers[0].url.pathname, /first-party-mass-weighted-anm-worker\.mjs$/u);
  assert.equal(workers[0].terminated, true);
  assert.equal(workers[0].terminationCount, 1);
});

test('mock worker errors, decoding failures, cancellation and timeout all terminate without fallback', async () => {
  for (const [event, payload, expected] of [
    ['message', { type: 'error', requestId: 1, code: 'FIRST_PARTY_MASS_WEIGHTED_ANM_INPUT_OR_MODEL_REJECTED', message: 'bad model' }, /INPUT_OR_MODEL_REJECTED/u],
    ['error', { message: 'worker load failure' }, /worker-load/u],
    ['messageerror', {}, /worker-message/u],
  ]) {
    const { adapter, workers } = mockAdapter(worker => worker.emit(event, payload));
    await assert.rejects(adapter.run(inputFor(0)), expected);
    assert.equal(workers[0].terminated, true);
  }
  const before = new AbortController(); before.abort();
  const pendingBefore = mockAdapter();
  await assert.rejects(pendingBefore.adapter.run(inputFor(0), { signal: before.signal }), error => error.name === 'AbortError');
  assert.equal(pendingBefore.workers.length, 0);
  const controller = new AbortController(), active = mockAdapter();
  const promise = active.adapter.run(inputFor(0), { signal: controller.signal }); controller.abort();
  await assert.rejects(promise, error => error.name === 'AbortError');
  assert.equal(active.workers[0].terminated, true);
  const cleared = [];
  const timed = mockAdapter(undefined, { setTimer(callback) { queueMicrotask(callback); return 73; }, clearTimer(id) { cleared.push(id); } });
  await assert.rejects(timed.adapter.run(inputFor(0)), error => error.name === 'TimeoutError');
  assert.deepEqual(cleared, [73]); assert.equal(timed.workers[0].terminated, true);
  class FailingWorker { constructor() { throw new Error('construction failed'); } }
  await assert.rejects(createFirstPartyMassWeightedANMAdapterForTest({ WorkerClass: FailingWorker }).run(inputFor(0)), /construction failed/u);
});

test('semantic reply validation rejects malformed metrics, geometry, provenance and residuals', async () => {
  const mutations = [
    reply => { reply.schema = 2; },
    reply => { reply.metrics.pop(); },
    reply => { reply.metrics[0].value = 5; },
    reply => { reply.metrics[4].label = 'Wrong eigenvalue'; },
    reply => { reply.metrics[4].units = 'Hz'; },
    reply => { reply.metrics[4].value = -1; },
    reply => { reply.metrics[4].value = 3; },
    reply => { reply.metrics[10].value += 0.01; },
    reply => { reply.metrics.at(-1).value = -1; },
    reply => { reply.metrics.at(-1).value = 1; },
    reply => { reply.network.nodeCoordinatesAngstrom[0][0] += 0.1; },
    reply => { reply.network.nodeLabels[0] = 'C1'; },
    reply => { reply.network.edges.pop(); },
    reply => { reply.network.nodeValues = [1, 1, 1, 1]; },
    reply => { reply.structure = { format: 'xyz', data: 'not supported in this mode' }; },
    reply => { reply.provenance.relativeMasses = '4, 4, 4, 4'; },
  ];
  for (const mutate of mutations) {
    const reply = referenceReply(); mutate(reply);
    const { adapter, workers } = mockAdapter(worker => worker.emit('message', { type: 'result', requestId: 1, result: reply }));
    await assert.rejects(adapter.run(inputFor(0)), TypeError);
    assert.equal(workers[0].terminated, true);
  }
  let getterCalls = 0;
  for (const target of ['top', 'metric', 'coordinate', 'provenance', 'nodeValues']) {
    const reply = referenceReply();
    const getter = { enumerable: true, get() { getterCalls += 1; throw Error('must not execute'); } };
    if (target === 'top') Object.defineProperty(reply, 'metrics', getter);
    if (target === 'metric') Object.defineProperty(reply.metrics[4], 'value', getter);
    if (target === 'coordinate') Object.defineProperty(reply.network.nodeCoordinatesAngstrom[0], '0', getter);
    if (target === 'provenance') Object.defineProperty(reply.provenance, 'engine', getter);
    if (target === 'nodeValues') { reply.network.nodeValues = [0, 0, 0, 0]; Object.defineProperty(reply.network.nodeValues, '0', getter); }
    assert.throws(() => validateFirstPartyMassWeightedANMReply(reply, inputFor(0)), TypeError);
  }
  assert.equal(getterCalls, 0);
});
