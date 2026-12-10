const REQUIRED_KEYS = ['name', 'coordinatesAngstrom', 'siteLabels', 'binEdgesAngstrom'];
const MAX_INPUT_CHARS = 32_000;
const MIN_POINTS = 2;
const MAX_POINTS = 32;
const MAX_COORDINATE_ANGSTROM = 200;
const MIN_EDGE_COUNT = 2;
const MAX_EDGE_COUNT = 33;
const MAX_EDGE_ANGSTROM = 700;

function isPlainRecord(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function copyDenseOrdinaryArray(value, expectedLength) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) return null;
  const lengthDescriptor = Object.getOwnPropertyDescriptor(value, 'length');
  if (!lengthDescriptor || !Object.hasOwn(lengthDescriptor, 'value')
    || !Number.isSafeInteger(lengthDescriptor.value) || lengthDescriptor.value !== expectedLength) return null;
  const keys = Reflect.ownKeys(value);
  if (keys.length !== expectedLength + 1 || !keys.includes('length')) return null;
  const copy = new Array(expectedLength);
  for (let index = 0; index < expectedLength; index++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (!descriptor || !Object.hasOwn(descriptor, 'value')) return null;
    copy[index] = descriptor.value;
  }
  return copy;
}

function inertArray(values) {
  const copy = new Array(values.length);
  for (let index = 0; index < values.length; index++) copy[index] = values[index];
  // Do not let an inherited Array.prototype.toJSON alter the bounded copy.
  Object.defineProperty(copy, 'toJSON', { value: undefined, enumerable: false });
  return copy;
}

function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
}

function inRange(value, lower, upper) {
  return finiteNumber(value) && value >= lower && value <= upper;
}

function readArrayLength(value, minimum, maximum, label) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) {
    throw new TypeError(`${label} must be an ordinary array.`);
  }
  const descriptor = Object.getOwnPropertyDescriptor(value, 'length');
  const length = descriptor && Object.hasOwn(descriptor, 'value') ? descriptor.value : NaN;
  if (!Number.isSafeInteger(length) || length < minimum || length > maximum) {
    throw new RangeError(`${label} count must be between ${minimum} and ${maximum}.`);
  }
  return length;
}

export function validateFirstPartyPairDistanceHistogramInput(value) {
  if (!isPlainRecord(value)) throw new TypeError('Pair-distance histogram input must be a plain JSON object.');
  const keys = Reflect.ownKeys(value);
  if (keys.length !== REQUIRED_KEYS.length
    || keys.some(key => typeof key !== 'string' || !REQUIRED_KEYS.includes(key))
    || REQUIRED_KEYS.some(key => !Object.hasOwn(value, key))) {
    throw new TypeError(`Pair-distance histogram input must contain exactly: ${REQUIRED_KEYS.join(', ')}.`);
  }

  const raw = Object.create(null);
  for (const key of REQUIRED_KEYS) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError('Input fields must be ordinary data properties.');
    }
    raw[key] = descriptor.value;
  }
  if (typeof raw.name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,47}$/.test(raw.name)) {
    throw new TypeError('Name must be 1–48 compact ASCII letters, digits, spaces, periods, underscores, or hyphens and start with a letter or digit.');
  }

  const pointCount = readArrayLength(raw.coordinatesAngstrom, MIN_POINTS, MAX_POINTS, 'Point');
  const rawCoordinates = copyDenseOrdinaryArray(raw.coordinatesAngstrom, pointCount);
  if (!rawCoordinates) throw new TypeError('Coordinates must be dense ordinary arrays with no extra properties.');
  const coordinatesAngstrom = new Array(pointCount);
  for (let pointIndex = 0; pointIndex < pointCount; pointIndex++) {
    const point = copyDenseOrdinaryArray(rawCoordinates[pointIndex], 3);
    if (!point) throw new TypeError('Each coordinate must be an ordinary dense triple with no extra properties.');
    const copiedPoint = new Array(3);
    for (let axis = 0; axis < 3; axis++) {
      const component = point[axis];
      if (!inRange(component, -MAX_COORDINATE_ANGSTROM, MAX_COORDINATE_ANGSTROM)) {
        throw new RangeError(`Coordinates must be finite triples within ±${MAX_COORDINATE_ANGSTROM} Å.`);
      }
      copiedPoint[axis] = Object.is(component, -0) ? 0 : component;
    }
    coordinatesAngstrom[pointIndex] = copiedPoint;
  }

  const labelCount = readArrayLength(raw.siteLabels, pointCount, pointCount, 'Site-label');
  const rawLabels = copyDenseOrdinaryArray(raw.siteLabels, labelCount);
  if (!rawLabels) throw new TypeError('siteLabels must be an ordinary dense array with no extra properties.');
  const siteLabels = new Array(pointCount);
  const uniqueLabels = new Set();
  for (let pointIndex = 0; pointIndex < pointCount; pointIndex++) {
    const label = rawLabels[pointIndex];
    if (typeof label !== 'string' || !/^[A-Za-z0-9._-]{1,20}$/.test(label)) {
      throw new TypeError('Provide one compact 1–20 character ASCII label per point.');
    }
    if (uniqueLabels.has(label)) throw new RangeError('Site labels must be unique.');
    uniqueLabels.add(label);
    siteLabels[pointIndex] = label;
  }

  const edgeCount = readArrayLength(raw.binEdgesAngstrom, MIN_EDGE_COUNT, MAX_EDGE_COUNT, 'Bin-edge');
  const rawEdges = copyDenseOrdinaryArray(raw.binEdgesAngstrom, edgeCount);
  if (!rawEdges) throw new TypeError('binEdgesAngstrom must be an ordinary dense array with no extra properties.');
  const binEdgesAngstrom = new Array(edgeCount);
  for (let edgeIndex = 0; edgeIndex < edgeCount; edgeIndex++) {
    const edge = rawEdges[edgeIndex];
    if (!inRange(edge, 0, MAX_EDGE_ANGSTROM)) {
      throw new RangeError(`Bin edges must be finite and within 0–${MAX_EDGE_ANGSTROM} Å.`);
    }
    const normalizedEdge = Object.is(edge, -0) ? 0 : edge;
    if (edgeIndex > 0 && normalizedEdge <= binEdgesAngstrom[edgeIndex - 1]) {
      throw new RangeError('Bin edges must be strictly increasing after normalizing -0 to 0.');
    }
    binEdgesAngstrom[edgeIndex] = normalizedEdge;
  }

  const serializable = Object.create(null);
  serializable.name = raw.name;
  const serializableCoordinates = new Array(pointCount);
  for (let pointIndex = 0; pointIndex < pointCount; pointIndex++) {
    serializableCoordinates[pointIndex] = inertArray(coordinatesAngstrom[pointIndex]);
  }
  serializable.coordinatesAngstrom = inertArray(serializableCoordinates);
  serializable.siteLabels = inertArray(siteLabels);
  serializable.binEdgesAngstrom = inertArray(binEdgesAngstrom);
  let encoded;
  try { encoded = JSON.stringify(serializable); }
  catch { throw new TypeError('Validated pair-distance histogram input could not be serialized.'); }
  if (typeof encoded !== 'string' || encoded.length > MAX_INPUT_CHARS) {
    throw new RangeError(`Pair-distance histogram input must be at most ${MAX_INPUT_CHARS} serialized JSON characters.`);
  }

  return { name: raw.name, coordinatesAngstrom, siteLabels, binEdgesAngstrom };
}

export const firstPartyPairDistanceHistogramInputLimits = Object.freeze({
  maxInputChars: MAX_INPUT_CHARS,
  minPoints: MIN_POINTS,
  maxPoints: MAX_POINTS,
  maxCoordinateAbsoluteAngstrom: MAX_COORDINATE_ANGSTROM,
  minEdgeCount: MIN_EDGE_COUNT,
  maxEdgeCount: MAX_EDGE_COUNT,
  maxBins: MAX_EDGE_COUNT - 1,
  minEdgeAngstrom: 0,
  maxEdgeAngstrom: MAX_EDGE_ANGSTROM,
  maxMetrics: 10 + (MAX_EDGE_COUNT - 1),
  coincidentPointsAllowed: true,
});
