const REQUIRED_KEYS = Object.freeze(['name', 'coordinatesAngstrom', 'siteLabels', 'torsions']);
const MIN_SITES = 4;
const MAX_SITES = 64;
const MAX_COORDINATE = 200;
const MIN_TORSIONS = 1;
const MAX_TORSIONS = 2;
const MIN_ARM = 0.001;
const MAX_INPUT_CHARS = 32_000;

function ordinaryRecord(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype;
}

function ownKeysExactly(value, expected) {
  const keys = Reflect.ownKeys(value);
  return keys.length === expected.length
    && keys.every(key => typeof key === 'string' && expected.includes(key))
    && expected.every(key => Object.hasOwn(value, key));
}

function denseOrdinaryArray(value, minimum, maximum, label) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) {
    throw new TypeError(`${label} must be an ordinary array.`);
  }
  const lengthDescriptor = Object.getOwnPropertyDescriptor(value, 'length');
  const length = lengthDescriptor && Object.hasOwn(lengthDescriptor, 'value') ? lengthDescriptor.value : NaN;
  if (!Number.isSafeInteger(length) || length < minimum || length > maximum) {
    throw new RangeError(`${label} count must be between ${minimum} and ${maximum}.`);
  }
  const keys = Reflect.ownKeys(value);
  if (keys.length !== length + 1 || !keys.includes('length')) {
    throw new TypeError(`${label} must be dense and have no extra properties.`);
  }
  const copy = new Array(length);
  for (let index = 0; index < length; index++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (!descriptor || !Object.hasOwn(descriptor, 'value') || !descriptor.enumerable) {
      throw new TypeError(`${label} entries must be own data properties.`);
    }
    copy[index] = descriptor.value;
  }
  return copy;
}

function finiteBounded(value, limit) {
  return typeof value === 'number' && Number.isFinite(value) && Math.abs(value) <= limit;
}

function inertArray(values) {
  const copy = new Array(values.length);
  for (let index = 0; index < values.length; index++) copy[index] = values[index];
  Object.defineProperty(copy, 'toJSON', { value: undefined, enumerable: false });
  return copy;
}

export function validateFirstPartySignedTorsionGeometryInput(value) {
  if (!ordinaryRecord(value)) throw new TypeError('Torsion input must be a plain JSON object.');
  if (!ownKeysExactly(value, REQUIRED_KEYS)) {
    throw new TypeError(`Torsion input must contain exactly: ${REQUIRED_KEYS.join(', ')}.`);
  }
  const raw = Object.create(null);
  for (const key of REQUIRED_KEYS) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.hasOwn(descriptor, 'value') || !descriptor.enumerable) {
      throw new TypeError('Torsion input fields must be own enumerable data properties.');
    }
    raw[key] = descriptor.value;
  }
  if (typeof raw.name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,47}$/.test(raw.name)) {
    throw new TypeError('Name must use 1-48 compact ASCII letters, digits, underscores, or hyphens.');
  }

  const coordinateRows = denseOrdinaryArray(raw.coordinatesAngstrom, MIN_SITES, MAX_SITES, 'Coordinate');
  const coordinatesAngstrom = new Array(coordinateRows.length);
  for (let site = 0; site < coordinateRows.length; site++) {
    const point = denseOrdinaryArray(coordinateRows[site], 3, 3, 'Coordinate triple');
    const copiedPoint = new Array(3);
    for (let axis = 0; axis < 3; axis++) {
      const component = point[axis];
      if (!finiteBounded(component, MAX_COORDINATE)) {
        throw new RangeError(`Coordinates must be finite and within +/-${MAX_COORDINATE} Angstrom.`);
      }
      copiedPoint[axis] = Object.is(component, -0) ? 0 : component;
    }
    coordinatesAngstrom[site] = copiedPoint;
  }

  const labelRows = denseOrdinaryArray(raw.siteLabels, coordinatesAngstrom.length, coordinatesAngstrom.length, 'Site label');
  const siteLabels = new Array(labelRows.length);
  const labelsSeen = new Set();
  for (let index = 0; index < labelRows.length; index++) {
    const label = labelRows[index];
    if (typeof label !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,19}$/.test(label)) {
      throw new TypeError('Labels must be 1-20 compact ASCII letters, digits, underscores, or hyphens.');
    }
    if (labelsSeen.has(label)) throw new RangeError('Site labels must be unique.');
    labelsSeen.add(label);
    siteLabels[index] = label;
  }

  const queryRows = denseOrdinaryArray(raw.torsions, MIN_TORSIONS, MAX_TORSIONS, 'Torsion query');
  const torsions = new Array(queryRows.length);
  const querySets = new Set();
  for (let query = 0; query < queryRows.length; query++) {
    const row = denseOrdinaryArray(queryRows[query], 4, 4, 'Torsion index tuple');
    const tuple = new Array(4);
    const seen = new Set();
    for (let position = 0; position < 4; position++) {
      const index = row[position];
      if (!Number.isSafeInteger(index) || index < 0 || index >= coordinatesAngstrom.length) {
        throw new RangeError('Torsion indices must be safe in-range site indices.');
      }
      if (seen.has(index)) throw new RangeError('Each torsion must reference four distinct sites.');
      seen.add(index);
      tuple[position] = index;
    }
    const key = tuple.join(',');
    const reverse = tuple.slice().reverse().join(',');
    if (querySets.has(key) || querySets.has(reverse)) {
      throw new RangeError('Duplicate or completely reversed equivalent torsion queries are not allowed.');
    }
    querySets.add(key);
    torsions[query] = tuple;
  }

  const serializable = Object.create(null);
  serializable.name = raw.name;
  const serialCoordinates = coordinatesAngstrom.map(point => inertArray(point));
  serializable.coordinatesAngstrom = inertArray(serialCoordinates);
  serializable.siteLabels = inertArray(siteLabels);
  serializable.torsions = inertArray(torsions.map(tuple => inertArray(tuple)));
  let encoded;
  try { encoded = JSON.stringify(serializable); }
  catch { throw new TypeError('Validated input copy could not be serialized.'); }
  if (typeof encoded !== 'string' || encoded.length > MAX_INPUT_CHARS) {
    throw new RangeError(`Torsion input must be at most ${MAX_INPUT_CHARS} serialized JSON characters.`);
  }
  for (const point of coordinatesAngstrom) Object.freeze(point);
  for (const tuple of torsions) Object.freeze(tuple);
  Object.freeze(coordinatesAngstrom);
  Object.freeze(siteLabels);
  Object.freeze(torsions);
  return Object.freeze({ name: raw.name, coordinatesAngstrom, siteLabels, torsions });
}

export const firstPartySignedTorsionGeometryInputLimits = Object.freeze({
  exactKeys: REQUIRED_KEYS,
  minSites: MIN_SITES,
  maxSites: MAX_SITES,
  maxCoordinateAbsoluteAngstrom: MAX_COORDINATE,
  minQueries: MIN_TORSIONS,
  maxQueries: MAX_TORSIONS,
  minArmLengthAngstrom: MIN_ARM,
  maxSerializedJSONCharacters: MAX_INPUT_CHARS,
  queryIndicesDistinct: true,
  reversedEquivalentQueriesRejected: true,
  ordinaryDescriptorsOnly: true,
  proxyTrapResistance: false,
});
