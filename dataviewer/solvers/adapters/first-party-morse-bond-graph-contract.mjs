const REQUIRED_KEYS = Object.freeze([
  'name', 'coordinatesAngstrom', 'siteLabels', 'bonds',
  'dissociationEnergyKjMol', 'rangeInverseAngstrom', 'equilibriumDistanceAngstrom',
]);
const MAX_INPUT_CHARS = 16_384;
const MIN_SITES = 2;
const MAX_SITES = 16;
const MIN_BONDS = 1;
const MAX_BONDS = 24;
const MAX_COORDINATE_ANGSTROM = 20;
const MIN_BONDED_SEPARATION_ANGSTROM = 0.1;
const EXPONENT_MIN = -8;
const EXPONENT_MAX = 40;
const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,47}/u;
const LABEL_PATTERN = /^[A-Za-z0-9._-]{1,20}/u;

function isPlainRecord(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function fullMatch(pattern, value) {
  const match = pattern.exec(value);
  return match !== null && match[0] === value;
}

function readDenseArray(value, expectedLength) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) return null;
  const lengthDescriptor = Object.getOwnPropertyDescriptor(value, 'length');
  if (!lengthDescriptor || !Object.hasOwn(lengthDescriptor, 'value')
    || lengthDescriptor.enumerable || !Number.isSafeInteger(lengthDescriptor.value)
    || lengthDescriptor.value !== expectedLength) return null;
  const ownKeys = Reflect.ownKeys(value);
  if (ownKeys.length !== expectedLength + 1 || !ownKeys.includes('length')) return null;
  const copy = new Array(expectedLength);
  for (let index = 0; index < expectedLength; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (!descriptor || !Object.hasOwn(descriptor, 'value') || !descriptor.enumerable) return null;
    copy[index] = descriptor.value;
  }
  return copy;
}

function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function inertArray(values) {
  const copy = new Array(values.length);
  for (let index = 0; index < values.length; index += 1) copy[index] = values[index];
  Object.defineProperty(copy, 'toJSON', { value: undefined, enumerable: false });
  return copy;
}

function readExactRecord(value) {
  if (!isPlainRecord(value)) throw new TypeError('Morse bond graph input must be a plain JSON object.');
  const keys = Reflect.ownKeys(value);
  if (keys.length !== REQUIRED_KEYS.length
    || keys.some(key => typeof key !== 'string' || !REQUIRED_KEYS.includes(key))
    || REQUIRED_KEYS.some(key => !Object.hasOwn(value, key))) {
    throw new TypeError(`Morse bond graph input must contain exactly ${REQUIRED_KEYS.join(', ')}.`);
  }
  const copied = Object.create(null);
  for (const key of REQUIRED_KEYS) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.hasOwn(descriptor, 'value') || !descriptor.enumerable) {
      throw new TypeError('Morse bond graph input fields must be enumerable data properties.');
    }
    copied[key] = descriptor.value;
  }
  return copied;
}

function requireScalarArray(value, count, label) {
  const result = readDenseArray(value, count);
  if (!result) throw new TypeError(`${label} must be an ordinary dense array with no extra properties.`);
  return result;
}

export function validateFirstPartyMorseBondGraphInput(value) {
  const raw = readExactRecord(value);
  if (typeof raw.name !== 'string' || !fullMatch(NAME_PATTERN, raw.name)) {
    throw new TypeError('Morse bond graph name must be 1-48 ASCII letters, digits, spaces, periods, underscores, or hyphens and start with a letter or digit.');
  }

  const siteCount = Array.isArray(raw.coordinatesAngstrom)
    ? Object.getOwnPropertyDescriptor(raw.coordinatesAngstrom, 'length')?.value : 0;
  if (!Number.isSafeInteger(siteCount) || siteCount < MIN_SITES || siteCount > MAX_SITES) {
    throw new RangeError(`Morse bond graph must provide ${MIN_SITES}-${MAX_SITES} sites with dense coordinate triples.`);
  }
  const rawCoordinates = requireScalarArray(raw.coordinatesAngstrom, siteCount, 'Morse bond graph coordinates');
  const coordinatesAngstrom = new Array(siteCount);
  for (let site = 0; site < siteCount; site += 1) {
    const point = readDenseArray(rawCoordinates[site], 3);
    if (!point) throw new TypeError('Morse bond graph coordinates must contain ordinary dense triples with no extra properties.');
    for (let axis = 0; axis < 3; axis += 1) {
      if (!finiteNumber(point[axis]) || Math.abs(point[axis]) > MAX_COORDINATE_ANGSTROM) {
        throw new RangeError(`Morse bond graph coordinates must be finite triples within +/-${MAX_COORDINATE_ANGSTROM} Angstrom.`);
      }
      if (point[axis] === 0) point[axis] = 0;
    }
    coordinatesAngstrom[site] = point;
  }

  const siteLabels = requireScalarArray(raw.siteLabels, siteCount, 'Morse bond graph site labels');
  if (!siteLabels.every(label => typeof label === 'string' && fullMatch(LABEL_PATTERN, label))) {
    throw new TypeError('Morse bond graph must provide one compact 1-20 character ASCII label per site.');
  }
  if (new Set(siteLabels).size !== siteCount) throw new RangeError('Morse bond graph site labels must be unique.');

  const rawBondsLength = Array.isArray(raw.bonds)
    ? Object.getOwnPropertyDescriptor(raw.bonds, 'length')?.value : 0;
  if (!Number.isSafeInteger(rawBondsLength) || rawBondsLength < MIN_BONDS || rawBondsLength > MAX_BONDS) {
    throw new RangeError(`Morse bond graph must provide ${MIN_BONDS}-${MAX_BONDS} explicit edges.`);
  }
  const rawBonds = requireScalarArray(raw.bonds, rawBondsLength, 'Morse bond graph edges');
  const bonds = new Array(rawBondsLength);
  const seenEdges = new Set();
  for (let edgeIndex = 0; edgeIndex < rawBondsLength; edgeIndex += 1) {
    const endpoints = readDenseArray(rawBonds[edgeIndex], 2);
    if (!endpoints || !endpoints.every(Number.isSafeInteger)) {
      throw new TypeError('Each Morse bond graph edge must be a dense pair of safe integer indices.');
    }
    const [left, right] = endpoints;
    if (left < 0 || right < 0 || left >= siteCount || right >= siteCount || left === right) {
      throw new RangeError('Morse bond graph edge indices must be distinct and within the supplied site list.');
    }
    const first = Math.min(left, right);
    const second = Math.max(left, right);
    const pairKey = `${first}:${second}`;
    if (seenEdges.has(pairKey)) throw new RangeError('Morse bond graph edges must be unique regardless of endpoint order.');
    seenEdges.add(pairKey);
    bonds[edgeIndex] = [first, second];
  }

  const dissociationEnergyKjMol = raw.dissociationEnergyKjMol;
  const rangeInverseAngstrom = raw.rangeInverseAngstrom;
  const equilibriumDistanceAngstrom = raw.equilibriumDistanceAngstrom;
  if (!finiteNumber(dissociationEnergyKjMol) || dissociationEnergyKjMol < 0.1 || dissociationEnergyKjMol > 100) {
    throw new RangeError('Morse bond graph dissociationEnergyKjMol must be finite and within [0.1, 100].');
  }
  if (!finiteNumber(rangeInverseAngstrom) || rangeInverseAngstrom < 0.1 || rangeInverseAngstrom > 4) {
    throw new RangeError('Morse bond graph rangeInverseAngstrom must be finite and within [0.1, 4].');
  }
  if (!finiteNumber(equilibriumDistanceAngstrom) || equilibriumDistanceAngstrom < 0.1 || equilibriumDistanceAngstrom > 5) {
    throw new RangeError('Morse bond graph equilibriumDistanceAngstrom must be finite and within [0.1, 5].');
  }

  for (const [first, second] of bonds) {
    const deltaX = coordinatesAngstrom[first][0] - coordinatesAngstrom[second][0];
    const deltaY = coordinatesAngstrom[first][1] - coordinatesAngstrom[second][1];
    const deltaZ = coordinatesAngstrom[first][2] - coordinatesAngstrom[second][2];
    const separation = Math.hypot(deltaX, deltaY, deltaZ);
    if (!Number.isFinite(separation) || separation < MIN_BONDED_SEPARATION_ANGSTROM) {
      throw new RangeError(`Morse bond graph bonded separation must be at least ${MIN_BONDED_SEPARATION_ANGSTROM} Angstrom.`);
    }
    const exponent = rangeInverseAngstrom * (separation - equilibriumDistanceAngstrom);
    if (!Number.isFinite(exponent) || exponent < EXPONENT_MIN || exponent > EXPONENT_MAX) {
      throw new RangeError(`Morse bond graph exponent x must be within [${EXPONENT_MIN}, ${EXPONENT_MAX}].`);
    }
  }

  const sanitized = {
    name: raw.name,
    coordinatesAngstrom,
    siteLabels: [...siteLabels],
    bonds,
    dissociationEnergyKjMol,
    rangeInverseAngstrom,
    equilibriumDistanceAngstrom,
  };
  const serializable = Object.create(null);
  serializable.name = sanitized.name;
  serializable.coordinatesAngstrom = inertArray(sanitized.coordinatesAngstrom.map(inertArray));
  serializable.siteLabels = inertArray(sanitized.siteLabels);
  serializable.bonds = inertArray(sanitized.bonds.map(inertArray));
  serializable.dissociationEnergyKjMol = sanitized.dissociationEnergyKjMol;
  serializable.rangeInverseAngstrom = sanitized.rangeInverseAngstrom;
  serializable.equilibriumDistanceAngstrom = sanitized.equilibriumDistanceAngstrom;
  let encoded;
  try { encoded = JSON.stringify(serializable); }
  catch { throw new TypeError('Morse bond graph sanitized input could not be serialized.'); }
  if (typeof encoded !== 'string' || encoded.length > MAX_INPUT_CHARS) {
    throw new RangeError(`Morse bond graph sanitized JSON must be no longer than ${MAX_INPUT_CHARS} characters.`);
  }
  return sanitized;
}

export const firstPartyMorseBondGraphInputLimits = Object.freeze({
  maxInputChars: MAX_INPUT_CHARS,
  minSites: MIN_SITES,
  maxSites: MAX_SITES,
  minBonds: MIN_BONDS,
  maxBonds: MAX_BONDS,
  maxCoordinateAngstrom: MAX_COORDINATE_ANGSTROM,
  minBondedSeparationAngstrom: MIN_BONDED_SEPARATION_ANGSTROM,
  exponentMin: EXPONENT_MIN,
  exponentMax: EXPONENT_MAX,
});
