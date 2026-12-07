import { lammpsLJAdapter } from './lammps-lj-adapter.mjs';
import { runLammpsHarmonicValence, runLammpsHarmonicDihedral } from './lammps-harmonic-valence-adapter.mjs';

const LJ_KEYS = ['initialDistance', 'epsilon', 'sigma', 'cutoff', 'maxIterations'];
const HARMONIC_KEYS = ['name', 'coordinatesReduced', 'siteLabels', 'bonds', 'angles'];
const DIHEDRAL_KEYS = [...HARMONIC_KEYS, 'dihedrals'];

function exactDataShape(input, expected) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.getPrototypeOf(input) !== Object.prototype) return false;
  const keys = Reflect.ownKeys(input);
  if (keys.length !== expected.length || keys.some(key => typeof key !== 'string' || !expected.includes(key))) return false;
  for (const key of expected) {
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    if (!descriptor || !Object.hasOwn(descriptor, 'value') || !descriptor.enumerable) return false;
  }
  return true;
}

export const lammpsDispatcher = Object.freeze({
  id: 'lammps-lj-pair',
  run(input, options) {
    if (exactDataShape(input, LJ_KEYS)) return lammpsLJAdapter.run(input, options);
    if (exactDataShape(input, HARMONIC_KEYS)) return runLammpsHarmonicValence(input, options);
    if (exactDataShape(input, DIHEDRAL_KEYS)) return runLammpsHarmonicDihedral(input, options);
    return Promise.reject(new TypeError('LAMMPS input must match exactly one supported input schema.'));
  },
});

export function createLammpsDispatcherForTest({ lj = lammpsLJAdapter, harmonic = { run: runLammpsHarmonicValence }, dihedral = { run: runLammpsHarmonicDihedral } } = {}) {
  return Object.freeze({ run(input, options) {
    if (exactDataShape(input, LJ_KEYS)) return lj.run(input, options);
    if (exactDataShape(input, HARMONIC_KEYS)) return harmonic.run(input, options);
    if (exactDataShape(input, DIHEDRAL_KEYS)) return dihedral.run(input, options);
    return Promise.reject(new TypeError('LAMMPS input must match exactly one supported input schema.'));
  } });
}
