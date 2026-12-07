import { runOpenMMLennardJones } from './openmm-lj-adapter.mjs';
import { runOpenMMHarmonicBond } from './openmm-harmonic-bond-adapter.mjs';

const LJ_KEYS = ['separationAngstrom', 'sigmaNm', 'epsilonKjMol'];
const HARMONIC_KEYS = ['mode', 'separationAngstrom', 'equilibriumDistanceNm', 'forceConstantKjMolNm2'];

function exactOwnDataShape(input, expected) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.getPrototypeOf(input) !== Object.prototype) return false;
  const keys = Reflect.ownKeys(input);
  if (keys.length !== expected.length || keys.some(key => typeof key !== 'string' || !expected.includes(key))) return false;
  return expected.every(key => {
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    return descriptor && Object.hasOwn(descriptor, 'value') && descriptor.enumerable;
  });
}

export function createOpenMMDispatcherForTest({ lj = runOpenMMLennardJones, harmonic = runOpenMMHarmonicBond } = {}) {
  if (typeof lj !== 'function' || typeof harmonic !== 'function') throw new TypeError('OpenMM dispatcher requires both named runners.');
  return Object.freeze({ run(input, options) {
    if (exactOwnDataShape(input, LJ_KEYS)) return lj(input, options);
    if (exactOwnDataShape(input, HARMONIC_KEYS)) return harmonic(input, options);
    return Promise.reject(new TypeError('OpenMM input must match exactly the three-key LJ or four-key harmonic-bond schema.'));
  } });
}

export function runOpenMMVariant(input, options) {
  return createOpenMMDispatcherForTest().run(input, options);
}
