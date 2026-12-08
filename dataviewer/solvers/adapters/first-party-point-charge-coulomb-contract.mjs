const REQUIRED_KEYS = ['name', 'coordinatesReduced', 'chargesReduced', 'siteLabels'];
const OPTIONAL_PROBE_KEYS = ['probeCoordinatesReduced', 'probeLabels'];
const MAX_INPUT_CHARS = 32_000;
const MIN_SITES = 2;
const MAX_SITES = 32;
const MIN_PROBES = 1;
const MAX_PROBES = 15;
const MAX_COORDINATE = 200;
const MAX_CHARGE = 8;
const MIN_PAIR_SEPARATION = 0.001;

function isPlainRecord(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function readDenseArray(value, expectedLength) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) return null;
  const lengthDescriptor = Object.getOwnPropertyDescriptor(value, 'length');
  if (!lengthDescriptor || !Object.hasOwn(lengthDescriptor, 'value')
    || !Number.isSafeInteger(lengthDescriptor.value) || lengthDescriptor.value !== expectedLength) return null;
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
  // Shadow a possibly modified Array.prototype hook on the sanitized copy.
  Object.defineProperty(copy, 'toJSON', { value: undefined, enumerable: false });
  return copy;
}

export function validateFirstPartyPointChargeCoulombInput(value) {
  if (!isPlainRecord(value)) throw new TypeError('Point-charge input must be a plain JSON object.');
  const keys = Reflect.ownKeys(value);
  const hasProbeCoordinates = Object.hasOwn(value, OPTIONAL_PROBE_KEYS[0]);
  const hasProbeLabels = Object.hasOwn(value, OPTIONAL_PROBE_KEYS[1]);
  const allowedKeys = hasProbeCoordinates && hasProbeLabels
    ? [...REQUIRED_KEYS, ...OPTIONAL_PROBE_KEYS] : REQUIRED_KEYS;
  if (keys.length !== allowedKeys.length
    || keys.some(key => typeof key !== 'string' || !allowedKeys.includes(key))
    || REQUIRED_KEYS.some(key => !Object.hasOwn(value, key))
    || hasProbeCoordinates !== hasProbeLabels) {
    throw new TypeError(`Point-charge input must contain exactly ${REQUIRED_KEYS.join(', ')} and optionally both ${OPTIONAL_PROBE_KEYS.join(', ')}.`);
  }

  const raw = Object.create(null);
  for (const key of allowedKeys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.hasOwn(descriptor, 'value')) {
      throw new TypeError('Point-charge input fields must be ordinary data properties.');
    }
    raw[key] = descriptor.value;
  }
  if (typeof raw.name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,47}$/u.test(raw.name)) {
    throw new TypeError('Name must be 1-48 compact ASCII letters, digits, spaces, periods, underscores, or hyphens and start with a letter or digit.');
  }

  const coordinateLength = Array.isArray(raw.coordinatesReduced)
    ? Object.getOwnPropertyDescriptor(raw.coordinatesReduced, 'length')?.value : 0;
  if (!Number.isSafeInteger(coordinateLength) || coordinateLength < MIN_SITES || coordinateLength > MAX_SITES) {
    throw new RangeError(`Provide ${MIN_SITES}-${MAX_SITES} sites with dense coordinate triples.`);
  }
  const rawCoordinates = readDenseArray(raw.coordinatesReduced, coordinateLength);
  if (!rawCoordinates) throw new TypeError('Coordinates must be an ordinary dense array with no extra properties.');
  const coordinatesReduced = new Array(coordinateLength);
  for (let site = 0; site < coordinateLength; site++) {
    const point = readDenseArray(rawCoordinates[site], 3);
    if (!point) throw new TypeError('Each coordinate must be an ordinary dense triple with no extra properties.');
    for (let axis = 0; axis < 3; axis++) {
      if (!finiteNumber(point[axis]) || Math.abs(point[axis]) > MAX_COORDINATE) {
        throw new RangeError(`Coordinates must be finite triples within +/-${MAX_COORDINATE} reduced length.`);
      }
    }
    coordinatesReduced[site] = point;
  }

  const chargesReduced = readDenseArray(raw.chargesReduced, coordinateLength);
  if (!chargesReduced || !chargesReduced.every(charge => finiteNumber(charge)
    && Math.abs(charge) <= MAX_CHARGE)) {
    throw new RangeError(`Provide one finite supplied charge per site within +/-${MAX_CHARGE} reduced charge.`);
  }
  const siteLabels = readDenseArray(raw.siteLabels, coordinateLength);
  if (!siteLabels || !siteLabels.every(label => typeof label === 'string'
    && /^[A-Za-z0-9._-]{1,20}$/u.test(label))) {
    throw new TypeError('Provide one compact 1-20 character ASCII label per site.');
  }
  if (new Set(siteLabels).size !== coordinateLength) throw new RangeError('Site labels must be unique.');

  let probeCoordinatesReduced;
  let probeLabels;
  if (hasProbeCoordinates) {
    const probeLength = Array.isArray(raw.probeCoordinatesReduced)
      ? Object.getOwnPropertyDescriptor(raw.probeCoordinatesReduced, 'length')?.value : 0;
    if (!Number.isSafeInteger(probeLength) || probeLength < MIN_PROBES || probeLength > MAX_PROBES) {
      throw new RangeError(`Provide ${MIN_PROBES}-${MAX_PROBES} probes with dense coordinate triples.`);
    }
    const rawProbeCoordinates = readDenseArray(raw.probeCoordinatesReduced, probeLength);
    const rawProbeLabels = readDenseArray(raw.probeLabels, probeLength);
    if (!rawProbeCoordinates || !rawProbeLabels) {
      throw new TypeError('Probe coordinates and labels must be ordinary dense arrays with no extra properties.');
    }
    probeCoordinatesReduced = new Array(probeLength);
    for (let probe = 0; probe < probeLength; probe++) {
      const point = readDenseArray(rawProbeCoordinates[probe], 3);
      if (!point) throw new TypeError('Each probe coordinate must be an ordinary dense triple with no extra properties.');
      for (let axis = 0; axis < 3; axis++) {
        if (!finiteNumber(point[axis]) || Math.abs(point[axis]) > MAX_COORDINATE) {
          throw new RangeError(`Probe coordinates must be finite triples within +/-${MAX_COORDINATE} reduced length.`);
        }
      }
      probeCoordinatesReduced[probe] = point;
    }
    if (!rawProbeLabels.every(label => typeof label === 'string'
      && /^[A-Za-z0-9._-]{1,20}$/u.test(label))) {
      throw new TypeError('Provide one compact 1-20 character ASCII label per probe.');
    }
    probeLabels = rawProbeLabels;
    if (new Set([...siteLabels, ...probeLabels]).size !== coordinateLength + probeLength) {
      throw new RangeError('Source and probe labels must be globally unique.');
    }
    for (let probe = 0; probe < probeLength; probe++) {
      for (let site = 0; site < coordinateLength; site++) {
        const distance = Math.hypot(...[0, 1, 2].map(axis =>
          probeCoordinatesReduced[probe][axis] - coordinatesReduced[site][axis]));
        if (!Number.isFinite(distance) || distance < MIN_PAIR_SEPARATION) {
          throw new RangeError(`Every source-probe pair must be separated by at least ${MIN_PAIR_SEPARATION} reduced length, including zero-charge sources.`);
        }
      }
      for (let other = 0; other < probe; other++) {
        const distance = Math.hypot(...[0, 1, 2].map(axis =>
          probeCoordinatesReduced[probe][axis] - probeCoordinatesReduced[other][axis]));
        if (!Number.isFinite(distance) || distance < MIN_PAIR_SEPARATION) {
          throw new RangeError(`Every probe pair must be separated by at least ${MIN_PAIR_SEPARATION} reduced length.`);
        }
      }
    }
  }

  for (let first = 0; first < coordinateLength; first++) {
    for (let second = first + 1; second < coordinateLength; second++) {
      const distance = Math.hypot(
        coordinatesReduced[first][0] - coordinatesReduced[second][0],
        coordinatesReduced[first][1] - coordinatesReduced[second][1],
        coordinatesReduced[first][2] - coordinatesReduced[second][2],
      );
      if (!Number.isFinite(distance) || distance < MIN_PAIR_SEPARATION) {
        throw new RangeError(`Every site pair must be separated by at least ${MIN_PAIR_SEPARATION} reduced length, including pairs with zero charge.`);
      }
    }
  }

  // Serialize only a validated copy of primitive data; never stringify caller objects.
  const serializable = Object.create(null);
  serializable.name = raw.name;
  const serializableCoordinates = new Array(coordinateLength);
  for (let site = 0; site < coordinateLength; site++) {
    serializableCoordinates[site] = inertArray(coordinatesReduced[site]);
  }
  serializable.coordinatesReduced = inertArray(serializableCoordinates);
  serializable.chargesReduced = inertArray(chargesReduced);
  serializable.siteLabels = inertArray(siteLabels);
  if (hasProbeCoordinates) {
    const serializableProbeCoordinates = new Array(probeCoordinatesReduced.length);
    for (let probe = 0; probe < probeCoordinatesReduced.length; probe++) {
      serializableProbeCoordinates[probe] = inertArray(probeCoordinatesReduced[probe]);
    }
    serializable.probeCoordinatesReduced = inertArray(serializableProbeCoordinates);
    serializable.probeLabels = inertArray(probeLabels);
  }
  let encoded;
  try { encoded = JSON.stringify(serializable); }
  catch { throw new TypeError('Point-charge input copy could not be serialized.'); }
  if (typeof encoded !== 'string' || encoded.length > MAX_INPUT_CHARS) {
    throw new RangeError(`Point-charge input must be at most ${MAX_INPUT_CHARS} characters.`);
  }

  const sanitized = {
    name: raw.name,
    coordinatesReduced,
    chargesReduced,
    siteLabels,
  };
  if (hasProbeCoordinates) {
    sanitized.probeCoordinatesReduced = probeCoordinatesReduced;
    sanitized.probeLabels = probeLabels;
  }
  return sanitized;
}

export const firstPartyPointChargeCoulombInputLimits = Object.freeze({
  maxInputChars: MAX_INPUT_CHARS,
  minSites: MIN_SITES,
  maxSites: MAX_SITES,
  maxCoordinateAbsolute: MAX_COORDINATE,
  maxChargeAbsolute: MAX_CHARGE,
  minPairSeparation: MIN_PAIR_SEPARATION,
});
