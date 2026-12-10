import { validateFirstPartyMassInertiaInput } from './first-party-mass-inertia-contract.mjs';

const REQUIRED_KEYS = Object.freeze(['name', 'coordinatesAngstrom', 'massesDalton', 'siteLabels', 'maximumJ']);
const MAX_INPUT_CHARS = 32_000;
const MIN_SITES = 2;
const MAX_SITES = 64;

function ownDataDescriptors(value, label, expectedKeys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new TypeError(`${label} must be a plain JSON object.`);
  }
  const keys = Reflect.ownKeys(value);
  if (keys.length !== expectedKeys.length
    || keys.some(key => typeof key !== 'string' || !expectedKeys.includes(key))) {
    throw new TypeError(`${label} must contain exactly: ${expectedKeys.join(', ')}.`);
  }
  const descriptors = new Map();
  for (const key of expectedKeys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== true) {
      throw new TypeError(`${label} must contain only enumerable data fields.`);
    }
    descriptors.set(key, descriptor.value);
  }
  return descriptors;
}

function snapshotArray(value, label, { minimum = 0, maximum = MAX_SITES, exactLength } = {}) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) {
    throw new TypeError(`${label} must be a plain JSON array.`);
  }
  const lengthDescriptor = Object.getOwnPropertyDescriptor(value, 'length');
  const length = lengthDescriptor && Object.hasOwn(lengthDescriptor, 'value') ? lengthDescriptor.value : -1;
  if (!Number.isSafeInteger(length) || length < minimum || length > maximum
    || (exactLength !== undefined && length !== exactLength)) {
    throw new RangeError(`${label} has an invalid bounded array length.`);
  }
  const keys = Reflect.ownKeys(value);
  if (keys.length !== length + 1 || keys.some(key => key !== 'length'
    && (typeof key !== 'string' || !/^(0|[1-9][0-9]*)$/u.test(key) || Number(key) >= length))) {
    throw new TypeError(`${label} must be dense and cannot have symbolic, iterator, or extra properties.`);
  }
  const snapshot = [];
  for (let index = 0; index < length; index++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (!descriptor || !Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== true) {
      throw new TypeError(`${label} must contain dense enumerable data values.`);
    }
    snapshot.push(descriptor.value);
  }
  return snapshot;
}

export function validateFirstPartyLinearRigidRotorInput(value) {
  const descriptors = ownDataDescriptors(value, 'Linear-rigid-rotor input', REQUIRED_KEYS);
  const maximumJ = descriptors.get('maximumJ');
  if (!Number.isSafeInteger(maximumJ) || maximumJ < 1 || maximumJ > 20) {
    throw new RangeError('maximumJ must be an integer from 1 through 20.');
  }
  const name = descriptors.get('name');
  const rawCoordinates = descriptors.get('coordinatesAngstrom');
  const rawMasses = descriptors.get('massesDalton');
  const rawLabels = descriptors.get('siteLabels');
  const coordinateRows = snapshotArray(rawCoordinates, 'coordinatesAngstrom', { minimum: MIN_SITES, maximum: MAX_SITES });
  const coordinatesAngstrom = coordinateRows.map((row, index) => snapshotArray(row, `coordinatesAngstrom[${index}]`, { exactLength: 3, maximum: 3 }));
  const massesDalton = snapshotArray(rawMasses, 'massesDalton', { exactLength: coordinatesAngstrom.length, maximum: MAX_SITES });
  const siteLabels = snapshotArray(rawLabels, 'siteLabels', { exactLength: coordinatesAngstrom.length, maximum: MAX_SITES });

  if (typeof name !== 'string') {
    throw new TypeError('Name must contain 1–48 ASCII letters, digits, spaces, periods, underscores, or hyphens and start with a letter or digit.');
  }
  if (name.length > MAX_INPUT_CHARS) {
    throw new RangeError(`Linear-rigid-rotor input must be at most ${MAX_INPUT_CHARS} characters.`);
  }
  if (!/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,47}$/u.test(name)) {
    throw new TypeError('Name must contain 1–48 ASCII letters, digits, spaces, periods, underscores, or hyphens and start with a letter or digit.');
  }
  for (const point of coordinatesAngstrom) {
    if (point.some(component => typeof component !== 'number' || !Number.isFinite(component) || Math.abs(component) > 200)) {
      throw new RangeError('Coordinates must be dense finite triples within ±200 Å.');
    }
  }
  if (massesDalton.some(mass => typeof mass !== 'number' || !Number.isFinite(mass) || mass < 0.001 || mass > 10_000)) {
    throw new RangeError('Provide one finite supplied mass per site in [0.001, 10000] Da.');
  }
  const totalMass = massesDalton.reduce((sum, mass) => sum + mass, 0);
  if (!Number.isFinite(totalMass) || totalMass <= 0 || totalMass > 640_000) {
    throw new RangeError('Total supplied mass must be positive and at most 640000 Da.');
  }
  if (siteLabels.some(label => typeof label !== 'string' || !/^[A-Za-z0-9._-]{1,20}$/u.test(label))
    || new Set(siteLabels).size !== siteLabels.length) {
    throw new TypeError('Provide one unique compact 1–20 character ASCII label per site.');
  }

  const snapshot = { name, coordinatesAngstrom, massesDalton, siteLabels, maximumJ };
  let encoded;
  try { encoded = JSON.stringify(snapshot); }
  catch { throw new TypeError('Linear-rigid-rotor input must be JSON-serializable.'); }
  if (typeof encoded !== 'string' || encoded.length > MAX_INPUT_CHARS) {
    throw new RangeError(`Linear-rigid-rotor input must be at most ${MAX_INPUT_CHARS} characters.`);
  }
  const validated = validateFirstPartyMassInertiaInput({ name, coordinatesAngstrom, massesDalton, siteLabels });
  return { ...validated, maximumJ };
}

export const FirstPartyLinearRigidRotorInputLimits = Object.freeze({
  exactKeys: REQUIRED_KEYS,
  maxInputCharacters: MAX_INPUT_CHARS,
  minSites: MIN_SITES,
  maxSites: MAX_SITES,
  coordinateAbsMaxAngstrom: 200,
  minMassDalton: 0.001,
  maxMassDalton: 10_000,
  maxTotalMassDalton: 640_000,
  maximumJMin: 1,
  maximumJMax: 20,
});
