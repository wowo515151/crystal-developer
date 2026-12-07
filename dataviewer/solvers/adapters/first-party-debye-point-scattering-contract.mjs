const REQUIRED_KEYS = ['name', 'coordinatesReduced', 'weightsReduced', 'qValuesReduced', 'siteLabels'];
const MAX_INPUT_CHARS = 32_000;
const MIN_SITES = 2;
const MAX_SITES = 32;
const MAX_COORDINATE = 200;
const MAX_WEIGHT = 8;
const MIN_Q_COUNT = 1;
const MAX_Q_COUNT = 64;
const MAX_Q = 20;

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
  // Shadow inherited Array.prototype.toJSON on the inert copy.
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

export function validateFirstPartyDebyePointScatteringInput(value) {
  if (!isPlainRecord(value)) throw new TypeError('Scattering input must be a plain JSON object.');
  const keys = Reflect.ownKeys(value);
  if (keys.length !== REQUIRED_KEYS.length
    || keys.some(key => typeof key !== 'string' || !REQUIRED_KEYS.includes(key))
    || REQUIRED_KEYS.some(key => !Object.hasOwn(value, key))) {
    throw new TypeError(`Scattering input must contain exactly: ${REQUIRED_KEYS.join(', ')}.`);
  }

  const raw = Object.create(null);
  for (const key of REQUIRED_KEYS) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError('Scattering input fields must be ordinary data properties.');
    }
    raw[key] = descriptor.value;
  }
  if (typeof raw.name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,47}$/.test(raw.name)) {
    throw new TypeError('Name must be 1-48 compact ASCII letters, digits, spaces, periods, underscores, or hyphens and start with a letter or digit.');
  }

  const siteCount = readArrayLength(raw.coordinatesReduced, MIN_SITES, MAX_SITES, 'Site');
  const rawCoordinates = copyDenseOrdinaryArray(raw.coordinatesReduced, siteCount);
  if (!rawCoordinates) throw new TypeError('Coordinates must be an ordinary dense array with no extra properties.');
  const coordinatesReduced = new Array(siteCount);
  for (let site = 0; site < siteCount; site++) {
    const point = copyDenseOrdinaryArray(rawCoordinates[site], 3);
    if (!point) throw new TypeError('Each coordinate must be an ordinary dense triple with no extra properties.');
    const copiedPoint = new Array(3);
    for (let axis = 0; axis < 3; axis++) {
      const component = point[axis];
      if (!inRange(component, -MAX_COORDINATE, MAX_COORDINATE)) {
        throw new RangeError(`Coordinates must be finite triples within +/-${MAX_COORDINATE} reduced length.`);
      }
      copiedPoint[axis] = Object.is(component, -0) ? 0 : component;
    }
    coordinatesReduced[site] = copiedPoint;
  }

  const weightCount = readArrayLength(raw.weightsReduced, siteCount, siteCount, 'Weight');
  const rawWeights = copyDenseOrdinaryArray(raw.weightsReduced, weightCount);
  if (!rawWeights) throw new TypeError('Weights must be an ordinary dense array with no extra properties.');
  const weightsReduced = new Array(siteCount);
  for (let site = 0; site < siteCount; site++) {
    const weight = rawWeights[site];
    if (!inRange(weight, -MAX_WEIGHT, MAX_WEIGHT)) {
      throw new RangeError(`Provide one finite supplied real weight per site within +/-${MAX_WEIGHT} reduced amplitude.`);
    }
    weightsReduced[site] = Object.is(weight, -0) ? 0 : weight;
  }

  const qCount = readArrayLength(raw.qValuesReduced, MIN_Q_COUNT, MAX_Q_COUNT, 'q grid');
  const rawQValues = copyDenseOrdinaryArray(raw.qValuesReduced, qCount);
  if (!rawQValues) throw new TypeError('qValuesReduced must be an ordinary dense array with no extra properties.');
  const qValuesReduced = new Array(qCount);
  for (let index = 0; index < qCount; index++) {
    const valueAtQ = rawQValues[index];
    if (!inRange(valueAtQ, 0, MAX_Q)) {
      throw new RangeError(`q values must be finite and within 0..${MAX_Q} reduced inverse length.`);
    }
    const normalizedQ = Object.is(valueAtQ, -0) ? 0 : valueAtQ;
    if (index > 0 && normalizedQ <= qValuesReduced[index - 1]) {
      throw new RangeError('qValuesReduced must be strictly increasing after normalizing -0 to 0.');
    }
    qValuesReduced[index] = normalizedQ;
  }

  const labelCount = readArrayLength(raw.siteLabels, siteCount, siteCount, 'Site-label');
  const rawLabels = copyDenseOrdinaryArray(raw.siteLabels, labelCount);
  if (!rawLabels) throw new TypeError('siteLabels must be an ordinary dense array with no extra properties.');
  const siteLabels = new Array(siteCount);
  const uniqueLabels = new Set();
  for (let site = 0; site < siteCount; site++) {
    const label = rawLabels[site];
    if (typeof label !== 'string' || !/^[A-Za-z0-9._-]{1,20}$/.test(label)) {
      throw new TypeError('Provide one compact 1-20 character ASCII label per site.');
    }
    if (uniqueLabels.has(label)) throw new RangeError('Site labels must be unique.');
    uniqueLabels.add(label);
    siteLabels[site] = label;
  }

  // Serialize only an inert copy after every bounded shape and primitive is checked.
  const serializable = Object.create(null);
  serializable.name = raw.name;
  const serializableCoordinates = new Array(siteCount);
  for (let site = 0; site < siteCount; site++) serializableCoordinates[site] = inertArray(coordinatesReduced[site]);
  serializable.coordinatesReduced = inertArray(serializableCoordinates);
  serializable.weightsReduced = inertArray(weightsReduced);
  serializable.qValuesReduced = inertArray(qValuesReduced);
  serializable.siteLabels = inertArray(siteLabels);
  let encoded;
  try { encoded = JSON.stringify(serializable); }
  catch { throw new TypeError('Validated scattering input copy could not be serialized.'); }
  if (typeof encoded !== 'string' || encoded.length > MAX_INPUT_CHARS) {
    throw new RangeError(`Scattering input must be at most ${MAX_INPUT_CHARS} serialized JSON characters.`);
  }

  return { name: raw.name, coordinatesReduced, weightsReduced, qValuesReduced, siteLabels };
}

export const firstPartyDebyePointScatteringInputLimits = Object.freeze({
  maxInputChars: MAX_INPUT_CHARS,
  minSites: MIN_SITES,
  maxSites: MAX_SITES,
  maxCoordinateAbsolute: MAX_COORDINATE,
  maxWeightAbsolute: MAX_WEIGHT,
  minQCount: MIN_Q_COUNT,
  maxQCount: MAX_Q_COUNT,
  maxQ: MAX_Q,
  coincidencesAllowed: true,
  zeroWeightsAllowed: true,
});