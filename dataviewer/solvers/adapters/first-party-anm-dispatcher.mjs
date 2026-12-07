import { runFirstPartyANM } from './first-party-anm-adapter.mjs';
import { runFirstPartyMassWeightedANM } from './first-party-mass-weighted-anm-adapter.mjs';

const LEGACY_KEYS = ['name', 'coordinatesAngstrom', 'cutoffAngstrom', 'modeCount', 'springScale'];
const MASS_KEYS = [...LEGACY_KEYS, 'relativeMasses'];

function exactOwnDataShape(input, expected) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.getPrototypeOf(input) !== Object.prototype) return false;
  const keys = Reflect.ownKeys(input);
  if (keys.length !== expected.length || keys.some(key => typeof key !== 'string' || !expected.includes(key))) return false;
  return expected.every(key => {
    const descriptor = Object.getOwnPropertyDescriptor(input, key);
    return descriptor && Object.hasOwn(descriptor, 'value') && descriptor.enumerable;
  });
}

export function createFirstPartyANMDispatcherForTest({ legacy = runFirstPartyANM, massWeighted = runFirstPartyMassWeightedANM } = {}) {
  if (typeof legacy !== 'function' || typeof massWeighted !== 'function') throw new TypeError('ANM dispatcher requires both explicitly named runners.');
  return Object.freeze({ run(input, options) {
    if (exactOwnDataShape(input, LEGACY_KEYS)) return legacy(input, options);
    if (exactOwnDataShape(input, MASS_KEYS)) return massWeighted(input, options);
    return Promise.reject(new TypeError('ANM input must match exactly the five-key original or six-key relative-mass schema.'));
  } });
}

export function runFirstPartyANMVariant(input, options) {
  return createFirstPartyANMDispatcherForTest().run(input, options);
}
