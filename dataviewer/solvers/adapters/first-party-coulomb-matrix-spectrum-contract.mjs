const REQUIRED_KEYS = ['name', 'atomicNumbers', 'coordinatesBohr', 'siteLabels'];
const MAX_INPUT_CHARS = 32_000;
const MIN_ATOMS = 2;
const MAX_ATOMS = 24;
const MIN_ATOMIC_NUMBER = 1;
const MAX_ATOMIC_NUMBER = 18;
const MAX_COORDINATE_BOHR = 100;
const MIN_PAIR_DISTANCE_BOHR = 0.25;

function isPlainRecord(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function readDenseArray(value, expectedLength) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) return null;
  const ownKeys = Reflect.ownKeys(value);
  if (ownKeys.length !== expectedLength + 1 || !ownKeys.includes('length')) return null;
  const length = Object.getOwnPropertyDescriptor(value, 'length');
  if (!length || !Object.hasOwn(length, 'value') || length.value !== expectedLength) return null;
  const copy = new Array(expectedLength);
  for (let index = 0; index < expectedLength; index++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (!descriptor || !Object.hasOwn(descriptor, 'value')) return null;
    copy[index] = descriptor.value;
  }
  return copy;
}

function ownDataRecord(value, allowedKeys) {
  if (!isPlainRecord(value)) throw new TypeError('Coulomb-spectrum input must be a plain JSON object.');
  const keys = Reflect.ownKeys(value);
  if (keys.length !== allowedKeys.length || keys.some(key => typeof key !== 'string' || !allowedKeys.includes(key))) {
    throw new TypeError(`Coulomb-spectrum input must contain exactly: ${REQUIRED_KEYS.join(', ')}.`);
  }
  const record = Object.create(null);
  for (const key of allowedKeys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.hasOwn(descriptor, 'value')) throw new TypeError('Input fields must be ordinary data properties.');
    record[key] = descriptor.value;
  }
  return record;
}

export function validateFirstPartyCoulombMatrixSpectrumInput(value) {
  const raw = ownDataRecord(value, REQUIRED_KEYS);
  if (typeof raw.name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,47}$/u.test(raw.name)) {
    throw new TypeError('Name must contain 1–48 compact ASCII characters and start with a letter or digit.');
  }
  const count = Array.isArray(raw.atomicNumbers)
    ? Object.getOwnPropertyDescriptor(raw.atomicNumbers, 'length')?.value : 0;
  if (!Number.isSafeInteger(count) || count < MIN_ATOMS || count > MAX_ATOMS) {
    throw new RangeError(`Provide ${MIN_ATOMS}–${MAX_ATOMS} explicitly numbered atoms.`);
  }
  const atomicNumbers = readDenseArray(raw.atomicNumbers, count);
  const coordinates = readDenseArray(raw.coordinatesBohr, count);
  const labels = readDenseArray(raw.siteLabels, count);
  if (!atomicNumbers || !coordinates || !labels) throw new TypeError('Atom arrays must be ordinary dense arrays of equal length.');
  for (let atom = 0; atom < count; atom++) {
    if (!Number.isSafeInteger(atomicNumbers[atom])
      || atomicNumbers[atom] < MIN_ATOMIC_NUMBER || atomicNumbers[atom] > MAX_ATOMIC_NUMBER) {
      throw new RangeError(`Atomic numbers must be integers in [${MIN_ATOMIC_NUMBER}, ${MAX_ATOMIC_NUMBER}].`);
    }
    const point = readDenseArray(coordinates[atom], 3);
    if (!point || !point.every(component => typeof component === 'number'
      && Number.isFinite(component) && Math.abs(component) <= MAX_COORDINATE_BOHR)) {
      throw new RangeError(`Coordinates must be finite triples within ±${MAX_COORDINATE_BOHR} bohr.`);
    }
    coordinates[atom] = point;
    if (typeof labels[atom] !== 'string' || !/^[A-Za-z0-9._-]{1,20}$/u.test(labels[atom])) {
      throw new TypeError('Provide one compact 1–20 character ASCII site label per atom.');
    }
  }
  if (new Set(labels).size !== count) throw new RangeError('Site labels must be unique.');
  for (let first = 0; first < count; first++) {
    for (let second = first + 1; second < count; second++) {
      const distance = Math.hypot(
        coordinates[first][0] - coordinates[second][0],
        coordinates[first][1] - coordinates[second][1],
        coordinates[first][2] - coordinates[second][2],
      );
      if (!Number.isFinite(distance) || distance < MIN_PAIR_DISTANCE_BOHR) {
        throw new RangeError(`Every atom pair must be separated by at least ${MIN_PAIR_DISTANCE_BOHR} bohr.`);
      }
    }
  }
  const sanitized = { name: raw.name, atomicNumbers, coordinatesBohr: coordinates, siteLabels: labels };
  let encoded;
  try { encoded = JSON.stringify(sanitized); }
  catch { throw new TypeError('Coulomb-spectrum input copy could not be serialized.'); }
  if (typeof encoded !== 'string' || encoded.length > MAX_INPUT_CHARS) {
    throw new RangeError(`Coulomb-spectrum input must be at most ${MAX_INPUT_CHARS} characters.`);
  }
  return sanitized;
}

export const firstPartyCoulombMatrixSpectrumInputLimits = Object.freeze({
  maxInputChars: MAX_INPUT_CHARS,
  minAtoms: MIN_ATOMS,
  maxAtoms: MAX_ATOMS,
  minAtomicNumber: MIN_ATOMIC_NUMBER,
  maxAtomicNumber: MAX_ATOMIC_NUMBER,
  maxCoordinateBohrAbsolute: MAX_COORDINATE_BOHR,
  minPairDistanceBohr: MIN_PAIR_DISTANCE_BOHR,
});
