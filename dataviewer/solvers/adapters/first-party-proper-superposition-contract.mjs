const REQUIRED_KEYS = [
  'name',
  'sourceCoordinatesAngstrom',
  'targetCoordinatesAngstrom',
  'siteLabels',
];
const OPTIONAL_WEIGHT_KEY = 'relativeWeights';
const MAX_INPUT_CHARS = 32_000;
const MIN_SITES = 3;
const MAX_SITES = 64;
const MAX_COORDINATE_ANGSTROM = 200;
const MIN_RELATIVE_WEIGHT = 1e-4;
const MAX_RELATIVE_WEIGHT = 1e4;

function isPlainRecord(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function ordinaryArrayLength(value) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) return null;
  const descriptor = Object.getOwnPropertyDescriptor(value, 'length');
  if (!descriptor || !Object.hasOwn(descriptor, 'value')
    || !Number.isSafeInteger(descriptor.value) || descriptor.value < 0) return null;
  return descriptor.value;
}

function readDenseArray(value, expectedLength) {
  if (ordinaryArrayLength(value) !== expectedLength) return null;
  const ownKeys = Reflect.ownKeys(value);
  if (ownKeys.length !== expectedLength + 1 || !ownKeys.includes('length')) return null;
  const copy = new Array(expectedLength);
  for (let index = 0; index < expectedLength; index++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (!descriptor || !Object.hasOwn(descriptor, 'value')) return null;
    copy[index] = descriptor.value;
  }
  return copy;
}

function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function inertArray(values) {
  const copy = new Array(values.length);
  for (let index = 0; index < values.length; index++) copy[index] = values[index];
  // Keep an inherited Array.prototype.toJSON hook off this sanitized array.
  Object.defineProperty(copy, 'toJSON', { value: undefined, enumerable: false });
  return copy;
}

export function validateFirstPartyProperSuperpositionInput(value) {
  if (!isPlainRecord(value)) throw new TypeError('Proper-superposition input must be a plain JSON object.');
  const keys = Reflect.ownKeys(value);
  const allowedKeys = [...REQUIRED_KEYS, OPTIONAL_WEIGHT_KEY];
  if ((keys.length !== REQUIRED_KEYS.length && keys.length !== allowedKeys.length)
    || keys.some(key => typeof key !== 'string' || !allowedKeys.includes(key))
    || REQUIRED_KEYS.some(key => !Object.hasOwn(value, key))) {
    throw new TypeError(`Proper-superposition input must contain exactly: ${REQUIRED_KEYS.join(', ')}, with optional ${OPTIONAL_WEIGHT_KEY}.`);
  }
  const hasRelativeWeights = Object.hasOwn(value, OPTIONAL_WEIGHT_KEY);
  const raw = Object.create(null);
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError('Proper-superposition input fields must be ordinary data properties.');
    }
    raw[key] = descriptor.value;
  }
  if (typeof raw.name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,47}$/u.test(raw.name)) {
    throw new TypeError('Name must contain 1–48 ASCII letters, digits, spaces, periods, underscores, or hyphens and start with a letter or digit.');
  }

  const count = ordinaryArrayLength(raw.sourceCoordinatesAngstrom);
  if (!Number.isSafeInteger(count) || count < MIN_SITES || count > MAX_SITES) {
    throw new RangeError(`Provide ${MIN_SITES}–${MAX_SITES} paired coordinate triples.`);
  }
  const rawSource = readDenseArray(raw.sourceCoordinatesAngstrom, count);
  const rawTarget = readDenseArray(raw.targetCoordinatesAngstrom, count);
  if (!rawSource || !rawTarget) throw new RangeError(`Provide ${MIN_SITES}–${MAX_SITES} paired coordinate triples.`);

  const sourceCoordinatesAngstrom = new Array(count);
  const targetCoordinatesAngstrom = new Array(count);
  for (const [label, rawPoints, output] of [
    ['Source', rawSource, sourceCoordinatesAngstrom],
    ['Target', rawTarget, targetCoordinatesAngstrom],
  ]) {
    for (let index = 0; index < count; index++) {
      const point = readDenseArray(rawPoints[index], 3);
      if (!point || !point.every(value => finiteNumber(value) && Math.abs(value) <= MAX_COORDINATE_ANGSTROM)) {
        throw new RangeError(`${label} coordinates must be dense, finite triples within ±${MAX_COORDINATE_ANGSTROM} Å.`);
      }
      output[index] = point;
    }
  }

  const siteLabels = readDenseArray(raw.siteLabels, count);
  if (!siteLabels || !siteLabels.every(label => typeof label === 'string'
    && /^[A-Za-z0-9._-]{1,20}$/u.test(label))) {
    throw new TypeError('Provide one 1–20 character compact ASCII site label per paired site.');
  }
  if (new Set(siteLabels).size !== count) throw new RangeError('Site labels must be unique.');

  let relativeWeights;
  if (hasRelativeWeights) {
    relativeWeights = readDenseArray(raw[OPTIONAL_WEIGHT_KEY], count);
    if (!relativeWeights || !relativeWeights.every(value => finiteNumber(value)
      && value >= MIN_RELATIVE_WEIGHT && value <= MAX_RELATIVE_WEIGHT)) {
      throw new RangeError(`Provide one finite positive relative weight per pair within ${MIN_RELATIVE_WEIGHT}–${MAX_RELATIVE_WEIGHT}.`);
    }
  }

  // Serialize only a validated inert copy; never stringify caller-owned values.
  const serializable = Object.create(null);
  serializable.name = raw.name;
  const serializableSource = new Array(count);
  const serializableTarget = new Array(count);
  for (let index = 0; index < count; index++) {
    serializableSource[index] = inertArray(sourceCoordinatesAngstrom[index]);
    serializableTarget[index] = inertArray(targetCoordinatesAngstrom[index]);
  }
  serializable.sourceCoordinatesAngstrom = inertArray(serializableSource);
  serializable.targetCoordinatesAngstrom = inertArray(serializableTarget);
  serializable.siteLabels = inertArray(siteLabels);
  if (hasRelativeWeights) serializable.relativeWeights = inertArray(relativeWeights);
  let encoded;
  try { encoded = JSON.stringify(serializable); }
  catch { throw new TypeError('Proper-superposition input copy could not be serialized.'); }
  if (typeof encoded !== 'string' || encoded.length > MAX_INPUT_CHARS) {
    throw new RangeError(`Proper-superposition input must be at most ${MAX_INPUT_CHARS} characters.`);
  }

  const normalized = {
    name: raw.name,
    sourceCoordinatesAngstrom,
    targetCoordinatesAngstrom,
    siteLabels: [...siteLabels],
  };
  if (hasRelativeWeights) normalized.relativeWeights = [...relativeWeights];
  return normalized;
}
