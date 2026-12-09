const REQUIRED_KEYS = ['name', 'coordinatesAngstrom', 'siteLabels', 'sphereRadiiAngstrom'];
const OPTIONAL_KEYS = ['probeRadiusAngstrom', 'samplesPerSphere'];
const MAX_INPUT_CHARS = 32_000;
const MIN_SITES = 1;
const MAX_SITES = 24;
const MAX_COORDINATE_ANGSTROM = 1000;
const MIN_RADIUS_ANGSTROM = 0.05;
const MAX_RADIUS_ANGSTROM = 50;
const MAX_PROBE_RADIUS_ANGSTROM = 5;
const DEFAULT_PROBE_RADIUS_ANGSTROM = 0.25;
const ALLOWED_SAMPLE_COUNTS = Object.freeze([256, 1024, 4096]);
const DEFAULT_SAMPLES_PER_SPHERE = 1024;
const MAX_NEIGHBOR_CHECKS = 2_260_992;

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
  Object.defineProperty(copy, 'toJSON', { value: undefined, enumerable: false });
  return copy;
}

function finiteNumber(value) {
  return typeof value === 'number' && Number.isFinite(value);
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

export function validateFirstPartySphereUnionAreaInput(value) {
  if (!isPlainRecord(value)) throw new TypeError('Sphere-union-area input must be a plain JSON object.');
  const keys = Reflect.ownKeys(value);
  const allowedKeys = [...REQUIRED_KEYS, ...OPTIONAL_KEYS];
  if (keys.some(key => typeof key !== 'string' || !allowedKeys.includes(key))
    || REQUIRED_KEYS.some(key => !Object.hasOwn(value, key))) {
    throw new TypeError(`Sphere-union-area input requires ${REQUIRED_KEYS.join(', ')} and permits only ${OPTIONAL_KEYS.join(', ')} as optional fields.`);
  }

  const raw = Object.create(null);
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.hasOwn(descriptor, 'value')) throw new TypeError('Input fields must be ordinary data properties.');
    raw[key] = descriptor.value;
  }
  if (typeof raw.name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,47}$/.test(raw.name)) {
    throw new TypeError('Name must be 1–48 compact ASCII characters and start with a letter or digit.');
  }

  const siteCount = readArrayLength(raw.coordinatesAngstrom, MIN_SITES, MAX_SITES, 'Site');
  const rawCoordinates = copyDenseOrdinaryArray(raw.coordinatesAngstrom, siteCount);
  if (!rawCoordinates) throw new TypeError('Coordinates must be dense ordinary arrays with no extra properties.');
  const coordinatesAngstrom = new Array(siteCount);
  for (let site = 0; site < siteCount; site++) {
    const point = copyDenseOrdinaryArray(rawCoordinates[site], 3);
    if (!point) throw new TypeError('Each coordinate must be a dense ordinary triple with no extra properties.');
    const copied = new Array(3);
    for (let axis = 0; axis < 3; axis++) {
      const component = point[axis];
      if (!finiteNumber(component) || Math.abs(component) > MAX_COORDINATE_ANGSTROM) {
        throw new RangeError(`Coordinates must be finite triples within ±${MAX_COORDINATE_ANGSTROM} Å.`);
      }
      copied[axis] = Object.is(component, -0) ? 0 : component;
    }
    coordinatesAngstrom[site] = copied;
  }

  const rawLabels = copyDenseOrdinaryArray(raw.siteLabels, siteCount);
  if (!rawLabels) throw new TypeError('siteLabels must be a dense ordinary array matching the site count.');
  const siteLabels = new Array(siteCount);
  const uniqueLabels = new Set();
  for (let site = 0; site < siteCount; site++) {
    const label = rawLabels[site];
    if (typeof label !== 'string' || !/^[A-Za-z0-9._-]{1,20}$/.test(label)) {
      throw new TypeError('Provide one compact 1–20 character ASCII label per site.');
    }
    if (uniqueLabels.has(label)) throw new RangeError('Site labels must be unique.');
    uniqueLabels.add(label);
    siteLabels[site] = label;
  }

  const rawRadii = copyDenseOrdinaryArray(raw.sphereRadiiAngstrom, siteCount);
  if (!rawRadii) throw new TypeError('sphereRadiiAngstrom must be a dense ordinary array matching the site count.');
  const sphereRadiiAngstrom = new Array(siteCount);
  for (let site = 0; site < siteCount; site++) {
    const radius = rawRadii[site];
    if (!finiteNumber(radius) || radius < MIN_RADIUS_ANGSTROM || radius > MAX_RADIUS_ANGSTROM) {
      throw new RangeError(`Sphere radii must be finite and within ${MIN_RADIUS_ANGSTROM}–${MAX_RADIUS_ANGSTROM} Å.`);
    }
    sphereRadiiAngstrom[site] = radius;
  }

  const probeRadiusAngstrom = Object.hasOwn(raw, 'probeRadiusAngstrom')
    ? raw.probeRadiusAngstrom : DEFAULT_PROBE_RADIUS_ANGSTROM;
  if (!finiteNumber(probeRadiusAngstrom) || probeRadiusAngstrom < 0 || probeRadiusAngstrom > MAX_PROBE_RADIUS_ANGSTROM) {
    throw new RangeError(`probeRadiusAngstrom must be finite and within 0–${MAX_PROBE_RADIUS_ANGSTROM} Å.`);
  }
  const expandedRadiiAngstrom = sphereRadiiAngstrom.map(radius => radius + probeRadiusAngstrom);
  if (expandedRadiiAngstrom.some(radius => !Number.isFinite(radius) || radius <= 0)) {
    throw new RangeError('Expanded sphere radii must be finite and positive.');
  }

  const samplesPerSphere = Object.hasOwn(raw, 'samplesPerSphere') ? raw.samplesPerSphere : DEFAULT_SAMPLES_PER_SPHERE;
  if (!Number.isSafeInteger(samplesPerSphere) || !ALLOWED_SAMPLE_COUNTS.includes(samplesPerSphere)) {
    throw new RangeError(`samplesPerSphere must be one of ${ALLOWED_SAMPLE_COUNTS.join(', ')}.`);
  }
  const neighborChecks = siteCount * samplesPerSphere * (siteCount - 1);
  if (neighborChecks > MAX_NEIGHBOR_CHECKS) throw new RangeError('Sphere sampling exceeds its fixed comparison bound.');

  for (let first = 0; first < siteCount; first++) {
    for (let second = first + 1; second < siteCount; second++) {
      const a = coordinatesAngstrom[first], b = coordinatesAngstrom[second];
      if (a[0] === b[0] && a[1] === b[1] && a[2] === b[2]
        && expandedRadiiAngstrom[first] === expandedRadiiAngstrom[second]) {
        throw new RangeError('Exact duplicate expanded spheres are ambiguous and are not accepted.');
      }
    }
  }

  const serializable = Object.create(null);
  serializable.name = raw.name;
  serializable.coordinatesAngstrom = inertArray(coordinatesAngstrom.map(inertArray));
  serializable.siteLabels = inertArray(siteLabels);
  serializable.sphereRadiiAngstrom = inertArray(sphereRadiiAngstrom);
  serializable.probeRadiusAngstrom = probeRadiusAngstrom;
  serializable.samplesPerSphere = samplesPerSphere;
  let encoded;
  try { encoded = JSON.stringify(serializable); }
  catch { throw new TypeError('Validated sphere-union-area input could not be serialized.'); }
  if (typeof encoded !== 'string' || encoded.length > MAX_INPUT_CHARS) {
    throw new RangeError(`Sphere-union-area input must be at most ${MAX_INPUT_CHARS} serialized JSON characters.`);
  }

  return { name: raw.name, coordinatesAngstrom, siteLabels, sphereRadiiAngstrom,
    probeRadiusAngstrom, expandedRadiiAngstrom, samplesPerSphere, neighborChecks };
}

export const firstPartySphereUnionAreaInputLimits = Object.freeze({
  minSites: MIN_SITES,
  maxSites: MAX_SITES,
  maxCoordinateAbsoluteAngstrom: MAX_COORDINATE_ANGSTROM,
  minSphereRadiusAngstrom: MIN_RADIUS_ANGSTROM,
  maxSphereRadiusAngstrom: MAX_RADIUS_ANGSTROM,
  minProbeRadiusAngstrom: 0,
  maxProbeRadiusAngstrom: MAX_PROBE_RADIUS_ANGSTROM,
  defaultProbeRadiusAngstrom: DEFAULT_PROBE_RADIUS_ANGSTROM,
  allowedSamplesPerSphere: ALLOWED_SAMPLE_COUNTS,
  defaultSamplesPerSphere: DEFAULT_SAMPLES_PER_SPHERE,
  maxNeighborChecks: MAX_NEIGHBOR_CHECKS,
  maxInputChars: MAX_INPUT_CHARS,
});
