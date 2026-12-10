const REQUEST_KEYS = Object.freeze(['latticeVectorsAngstrom', 'millerIndices']);
const OPTIONAL_REQUEST_KEYS = Object.freeze(['fractionalSites']);
const CELL_KEYS = Object.freeze(['a', 'b', 'c']);
const SITE_KEYS = Object.freeze(['label', 'fractionalCoordinates']);

export const FirstPartyCellReciprocalPlaneInputLimits = Object.freeze({
  exactRequestKeys: REQUEST_KEYS,
  optionalRequestKeys: OPTIONAL_REQUEST_KEYS,
  exactCellKeys: CELL_KEYS,
  exactSiteKeys: SITE_KEYS,
  vectorComponents: 3,
  maximumAbsoluteCellComponentAngstrom: 100,
  minimumDirectVectorLengthAngstrom: 0.1,
  maximumDirectVectorLengthAngstrom: 100,
  minimumCellVolumeAngstrom3: 1e-6,
  maximumCellVolumeAngstrom3: 1e6,
  maximumConditionInfinity: 1e6,
  maximumAbsoluteMillerIndex: 20,
  maximumFractionalSites: 12,
  fractionalCoordinateMinimum: 0,
  fractionalCoordinateMaximumExclusive: 1,
  minimumReciprocalMagnitudeAngstromInv: 1e-6,
  maximumReciprocalMagnitudeAngstromInv: 1e3,
  maximumOutputCoordinateAngstrom: 1000,
});

function invalid(label) {
  throw new TypeError(`${label} does not match the bounded cell-geometry input contract.`);
}

function snapshotRecord(value, requiredKeys, optionalKeys, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) invalid(label);
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) invalid(label);
  const keys = Reflect.ownKeys(value);
  const allowed = new Set([...requiredKeys, ...optionalKeys]);
  if (keys.some(key => typeof key !== 'string' || !allowed.has(key))) invalid(label);
  for (const key of requiredKeys) if (!keys.includes(key)) invalid(label);
  const result = Object.create(null);
  for (const key of keys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.hasOwn(descriptor, 'value') || typeof descriptor.get === 'function'
      || typeof descriptor.set === 'function' || descriptor.enumerable !== true) invalid(label);
    result[key] = descriptor.value;
  }
  return result;
}

function snapshotDenseArray(value, expectedLength, maximumLength, label) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) invalid(label);
  const lengthDescriptor = Object.getOwnPropertyDescriptor(value, 'length');
  if (!lengthDescriptor || !Object.hasOwn(lengthDescriptor, 'value') || lengthDescriptor.enumerable !== false
    || !Number.isSafeInteger(lengthDescriptor.value)) invalid(label);
  const length = lengthDescriptor.value;
  if ((expectedLength !== null && length !== expectedLength) || length > maximumLength) invalid(label);
  const keys = Reflect.ownKeys(value);
  if (keys.length !== length + 1 || !keys.includes('length')) invalid(label);
  const copy = [];
  for (let index = 0; index < length; index++) {
    const key = String(index);
    if (!keys.includes(key)) invalid(label);
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== true
      || typeof descriptor.get === 'function' || typeof descriptor.set === 'function') invalid(label);
    copy.push(descriptor.value);
  }
  return copy;
}

const finiteVector = value => value.length === 3 && value.every(Number.isFinite);
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const vectorLength = vector => Math.hypot(...vector);
const rowSumMaximum = rows => Math.max(...rows.map(row => row.reduce((sum, value) => sum + Math.abs(value), 0)));

function validateBoundedCell(vectors) {
  const limits = FirstPartyCellReciprocalPlaneInputLimits;
  for (const vector of vectors) {
    if (!finiteVector(vector) || vector.some(component => Math.abs(component) > limits.maximumAbsoluteCellComponentAngstrom)) invalid('lattice vector');
    const length = vectorLength(vector);
    if (!Number.isFinite(length) || length < limits.minimumDirectVectorLengthAngstrom
      || length > limits.maximumDirectVectorLengthAngstrom) invalid('lattice vector length');
  }

  const scale = Math.max(...vectors.map(vectorLength));
  const scaled = vectors.map(vector => vector.map(component => component / scale));
  const scaledDeterminant = dot(scaled[0], cross(scaled[1], scaled[2]));
  if (!Number.isFinite(scaledDeterminant) || scaledDeterminant <= 0) invalid('right-handed cell');
  const volume = scaledDeterminant * scale * scale * scale;
  if (!Number.isFinite(volume) || volume < limits.minimumCellVolumeAngstrom3
    || volume > limits.maximumCellVolumeAngstrom3) invalid('cell volume');

  const reciprocalScaled = [
    cross(scaled[1], scaled[2]).map(value => value / scaledDeterminant),
    cross(scaled[2], scaled[0]).map(value => value / scaledDeterminant),
    cross(scaled[0], scaled[1]).map(value => value / scaledDeterminant),
  ];
  if (reciprocalScaled.some(vector => !finiteVector(vector))) invalid('cell inverse');
  const directMatrixRows = [0, 1, 2].map(axis => scaled.map(vector => vector[axis]));
  const conditionInfinity = rowSumMaximum(directMatrixRows) * rowSumMaximum(reciprocalScaled);
  if (!Number.isFinite(conditionInfinity) || conditionInfinity > limits.maximumConditionInfinity) invalid('cell conditioning');
}

function gcd(a, b) {
  let first = Math.abs(a), second = Math.abs(b);
  while (second !== 0) [first, second] = [second, first % second];
  return first;
}

function deeplyFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deeplyFreeze(child);
    Object.freeze(value);
  }
  return value;
}

export function validateFirstPartyCellReciprocalPlaneInput(untrustedInput) {
  const input = snapshotRecord(untrustedInput, REQUEST_KEYS, OPTIONAL_REQUEST_KEYS, 'request');
  const rawCell = snapshotRecord(input.latticeVectorsAngstrom, CELL_KEYS, [], 'latticeVectorsAngstrom');
  const vectors = CELL_KEYS.map(key => snapshotDenseArray(rawCell[key], 3, 3, `lattice vector ${key}`));
  const indices = snapshotDenseArray(input.millerIndices, 3, 3, 'millerIndices');
  if (!indices.every(index => Number.isSafeInteger(index) && Math.abs(index) <= FirstPartyCellReciprocalPlaneInputLimits.maximumAbsoluteMillerIndex)
    || indices.every(index => index === 0)) invalid('millerIndices');
  if (gcd(gcd(indices[0], indices[1]), indices[2]) !== 1) invalid('primitive Miller indices');

  let sites = [];
  if (Object.hasOwn(input, 'fractionalSites')) {
    const rawSites = snapshotDenseArray(input.fractionalSites, null, FirstPartyCellReciprocalPlaneInputLimits.maximumFractionalSites, 'fractionalSites');
    sites = rawSites.map((rawSite, index) => {
      const site = snapshotRecord(rawSite, SITE_KEYS, [], `fractional site ${index + 1}`);
      if (typeof site.label !== 'string' || !/^[A-Za-z0-9._-]{1,20}$/u.test(site.label)) invalid('fractional site label');
      const fractionalCoordinates = snapshotDenseArray(site.fractionalCoordinates, 3, 3, 'fractionalCoordinates');
      if (!finiteVector(fractionalCoordinates) || fractionalCoordinates.some(value => value < 0 || value >= 1)) invalid('fractionalCoordinates');
      return { label: site.label, fractionalCoordinates };
    });
    const labels = sites.map(site => site.label);
    if (new Set(labels).size !== labels.length) invalid('fractional site labels');
  }

  validateBoundedCell(vectors);
  return deeplyFreeze({
    latticeVectorsAngstrom: { a: vectors[0], b: vectors[1], c: vectors[2] },
    millerIndices: indices,
    fractionalSites: sites,
  });
}
