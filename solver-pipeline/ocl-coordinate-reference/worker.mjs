import * as OCL from '../../assets/solvers/openchemlib.js';

const ATOM_NUMBERS = Object.freeze([8, 1, 1]);
const CASES = Object.freeze([
  Object.freeze({ id: 'water-reference-a', coordinates: Object.freeze([[0, 0, 0], [0.96, 0, 0], [-0.24, 0.93, 0]]) }),
  Object.freeze({ id: 'water-reference-b', coordinates: Object.freeze([[0, 0, 0], [1.06, 0, 0], [-0.24, 0.93, 0]]) }),
]);
const STEPS_ANGSTROM = Object.freeze([1e-5, 2e-5]);
const COORDINATE_READBACK_TOLERANCE = 1e-12;
const MAX_STEP_GRADIENT_DIFFERENCE = 1e-4;
const MAX_RIGID_MOTION_ENERGY_DIFFERENCE = 1e-8;
const MIN_CASE_ENERGY_DIFFERENCE = 1e-4;
const SAFE_FAILURE_CODES = new Set([
  'coordinate-shape', 'molecule-size', 'atom-order', 'coordinate-value', 'coordinate-readback',
  'non-finite-energy', 'comparison-shape', 'unknown-transform', 'invalid-command', 'probe-already-used', 'result-size',
]);
const RESOURCES_URL = new URL('../../assets/solvers/resources.json', import.meta.url).href;
let resourcesReady;
let hasRun = false;

function assert(condition, code) {
  if (!condition) throw new Error(code);
}

async function initializeResources() {
  if (!resourcesReady) resourcesReady = OCL.Resources.registerFromUrl(RESOURCES_URL);
  await resourcesReady;
}

function makeMolecule(coordinates) {
  assert(Array.isArray(coordinates) && coordinates.length === 3, 'coordinate-shape');
  const molecule = new OCL.Molecule(3, 2);
  for (const atomicNumber of ATOM_NUMBERS) molecule.addAtom(atomicNumber);
  molecule.addBond(0, 1);
  molecule.addBond(0, 2);
  assert(molecule.getAllAtoms() === 3 && molecule.getAllBonds() === 2, 'molecule-size');
  for (let atom = 0; atom < 3; atom++) {
    assert(molecule.getAtomicNo(atom) === ATOM_NUMBERS[atom], 'atom-order');
    const point = coordinates[atom];
    assert(Array.isArray(point) && point.length === 3 && point.every(Number.isFinite), 'coordinate-value');
    molecule.setAtomX(atom, point[0]);
    molecule.setAtomY(atom, point[1]);
    molecule.setAtomZ(atom, point[2]);
    const actual = [molecule.getAtomX(atom), molecule.getAtomY(atom), molecule.getAtomZ(atom)];
    assert(actual.every((value, axis) => Math.abs(value - point[axis]) <= COORDINATE_READBACK_TOLERANCE), 'coordinate-readback');
  }
  return molecule;
}

function energyAt(coordinates) {
  const molecule = makeMolecule(coordinates);
  const field = new OCL.ForceFieldMMFF94(molecule, 'MMFF94');
  const energy = field.getTotalEnergy();
  assert(Number.isFinite(energy), 'non-finite-energy');
  return energy;
}

function offset(coordinates, atom, axis, delta) {
  return coordinates.map((point, index) => point.map((value, component) =>
    index === atom && component === axis ? value + delta : value));
}

function transform(coordinates, kind) {
  if (kind === 'translated') return coordinates.map(([x, y, z]) => [x + 3, y - 2, z + 1]);
  if (kind === 'rotated') return coordinates.map(([x, y, z]) => [-y, x, z]);
  throw new Error('unknown-transform');
}

function finiteDifference(coordinates, step) {
  const gradient = [];
  for (let atom = 0; atom < 3; atom++) {
    for (let axis = 0; axis < 3; axis++) {
      const plus = energyAt(offset(coordinates, atom, axis, step));
      const minus = energyAt(offset(coordinates, atom, axis, -step));
      gradient.push((plus - minus) / (2 * step));
    }
  }
  return gradient;
}

function maxAbsDifference(left, right) {
  assert(left.length === right.length && left.length > 0, 'comparison-shape');
  return Math.max(...left.map((value, index) => Math.abs(value - right[index])));
}

async function runFixedProbe() {
  await initializeResources();
  const cases = CASES.map(testCase => {
    const coordinates = testCase.coordinates.map(point => [...point]);
    const baseEnergy = energyAt(coordinates);
    const gradients = STEPS_ANGSTROM.map(step => ({ stepAngstrom: step, components: finiteDifference(coordinates, step) }));
    const translationEnergy = energyAt(transform(coordinates, 'translated'));
    const rotationEnergy = energyAt(transform(coordinates, 'rotated'));
    return {
      id: testCase.id,
      atomOrder: ['O', 'H', 'H'],
      atomicNumbers: [...ATOM_NUMBERS],
      coordinatesAngstrom: coordinates,
      baseEnergy,
      finiteDifferenceGradients: gradients,
      maxStepGradientDifference: maxAbsDifference(gradients[0].components, gradients[1].components),
      translatedEnergy: translationEnergy,
      translatedEnergyDifference: Math.abs(translationEnergy - baseEnergy),
      rotatedEnergy: rotationEnergy,
      rotatedEnergyDifference: Math.abs(rotationEnergy - baseEnergy),
    };
  });
  const maxStepGradientDifference = Math.max(...cases.map(item => item.maxStepGradientDifference));
  const maxTranslationEnergyDifference = Math.max(...cases.map(item => item.translatedEnergyDifference));
  const maxRotationEnergyDifference = Math.max(...cases.map(item => item.rotatedEnergyDifference));
  const absoluteCaseEnergyDifference = Math.abs(cases[1].baseEnergy - cases[0].baseEnergy);
  const allEnergiesAndGradientComponentsFinite = cases.every(item => Number.isFinite(item.baseEnergy)
    && Number.isFinite(item.translatedEnergy) && Number.isFinite(item.rotatedEnergy)
    && item.finiteDifferenceGradients.every(record => record.components.every(Number.isFinite)));
  const checks = {
    atomCountAndOrderCheckedAtEveryEnergyPoint: true,
    coordinateReadbackCheckedAtEveryEnergyPoint: true,
    coordinateReadbackToleranceAngstrom: COORDINATE_READBACK_TOLERANCE,
    allEnergiesAndGradientComponentsFinite,
    maxStepGradientDifference,
    stepAgreementPass: maxStepGradientDifference <= MAX_STEP_GRADIENT_DIFFERENCE,
    maxTranslationEnergyDifference,
    translationInvariancePass: maxTranslationEnergyDifference <= MAX_RIGID_MOTION_ENERGY_DIFFERENCE,
    maxRotationEnergyDifference,
    rotationInvariancePass: maxRotationEnergyDifference <= MAX_RIGID_MOTION_ENERGY_DIFFERENCE,
    absoluteCaseEnergyDifference,
    distinctCaseEnergyPass: absoluteCaseEnergyDifference > MIN_CASE_ENERGY_DIFFERENCE,
  };
  checks.allPredeclaredChecksPass = checks.allEnergiesAndGradientComponentsFinite && checks.stepAgreementPass
    && checks.translationInvariancePass && checks.rotationInvariancePass && checks.distinctCaseEnergyPass;
  return {
    schema: 1,
    kind: 'openchemlib-fixed-coordinate-mmff94-finite-difference-probe',
    engine: { name: 'OpenChemLib-JS', version: '9.26.0', modelVariant: 'MMFF94' },
    method: 'New force-field object per supplied-coordinate point; no conformer generation or minimization; componentwise central finite differences only.',
    units: {
      energy: 'kcal/mol (inherited from the existing first-party adapter; JS API docs do not state the energy unit)',
      gradient: 'kcal/(mol angstrom) by the probe coordinate convention (unit basis is inherited; JS API docs do not state coordinate units)',
    },
    checks,
    cases,
  };
}

self.addEventListener('message', async event => {
  const data = event.data;
  if (!data || typeof data !== 'object' || Array.isArray(data)
      || Object.keys(data).length !== 1 || data.type !== 'run-fixed-probe') {
    self.postMessage({ ok: false, error: 'invalid-command' });
    return;
  }
  if (hasRun) {
    self.postMessage({ ok: false, error: 'probe-already-used' });
    return;
  }
  hasRun = true;
  try {
    const result = await runFixedProbe();
    const encoded = JSON.stringify(result);
    assert(encoded.length <= 32 * 1024, 'result-size');
    self.postMessage({ ok: true, result });
  } catch (error) {
    const code = error instanceof Error ? error.message : '';
    self.postMessage({ ok: false, error: SAFE_FAILURE_CODES.has(code) ? code : 'forcefield-evaluation-failed' });
  }
});
