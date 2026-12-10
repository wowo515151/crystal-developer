import { validateCell } from '../../crystal/lattice.mjs';

const REQUEST_KEYS = Object.freeze(['latticeVectorsAngstrom', 'millerIndices', 'fractionalSites']);
const VECTOR_KEYS = Object.freeze(['a', 'b', 'c']);
const SITE_KEYS = Object.freeze(['label', 'fractionalCoordinates', 'weightReduced']);
const MAX_CELL_COMPONENT = 100;
const MIN_CELL_EDGE = 0.1;
const MAX_CELL_EDGE = 100;
const MIN_CELL_VOLUME = 1e-6;
const MAX_CELL_VOLUME = 1e6;
const MAX_CELL_CONDITION = 1e6;
const MAX_SITES = 32;
const MAX_SITE_COORDINATE = 1;
const MAX_WEIGHT = 8;
const MAX_INDEX = 20;
const MAX_SCENE_COMPONENT = 1000;

function reject(label) {
  throw new TypeError(`${label} does not match the bounded fractional phase-sum input contract.`);
}

function snapshotRecord(value, requiredKeys, label) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) reject(label);
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) reject(label);
  const keys = Reflect.ownKeys(value);
  if (keys.length !== requiredKeys.length
    || keys.some(key => typeof key !== 'string' || !requiredKeys.includes(key))) reject(label);

  const copy = Object.create(null);
  for (const key of requiredKeys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== true) reject(label);
    copy[key] = descriptor.value;
  }
  return copy;
}

function snapshotDenseArray(value, expectedLength, minimumLength, maximumLength, label) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) reject(label);
  const lengthDescriptor = Object.getOwnPropertyDescriptor(value, 'length');
  if (!lengthDescriptor || !Object.hasOwn(lengthDescriptor, 'value') || lengthDescriptor.enumerable !== false
    || !Number.isSafeInteger(lengthDescriptor.value)) reject(label);
  const length = lengthDescriptor.value;
  if ((expectedLength !== null && length !== expectedLength) || length < minimumLength || length > maximumLength) reject(label);

  const keys = Reflect.ownKeys(value);
  if (keys.length !== length + 1 || !keys.includes('length')) reject(label);
  const copy = new Array(length);
  for (let index = 0; index < length; index++) {
    const key = String(index);
    if (!keys.includes(key)) reject(label);
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== true) reject(label);
    copy[index] = descriptor.value;
  }
  return copy;
}

function finiteVector(value) {
  return value.length === 3 && value.every(Number.isFinite);
}

function dot(first, second) {
  return first[0] * second[0] + first[1] * second[1] + first[2] * second[2];
}

function cross(first, second) {
  return [
    first[1] * second[2] - first[2] * second[1],
    first[2] * second[0] - first[0] * second[2],
    first[0] * second[1] - first[1] * second[0],
  ];
}

function infinityNorm(rows) {
  return Math.max(...rows.map(row => row.reduce((sum, value) => sum + Math.abs(value), 0)));
}

function normalizeCell(rawCell) {
  const cellRecord = snapshotRecord(rawCell, VECTOR_KEYS, 'latticeVectorsAngstrom');
  const vectors = VECTOR_KEYS.map(key => snapshotDenseArray(cellRecord[key], 3, 3, 3, `lattice vector ${key}`));
  for (const vector of vectors) {
    if (!finiteVector(vector) || vector.some(value => Math.abs(value) > MAX_CELL_COMPONENT)) reject('lattice vector component');
  }

  // The accepted geometry helper provides owned length/angle normalization;
  // handedness and signed-volume bounds are enforced here before using it.
  const scale = Math.max(...vectors.map(vector => Math.hypot(...vector)));
  if (!Number.isFinite(scale) || scale <= 0) reject('lattice scale');
  const scaled = vectors.map(vector => vector.map(value => value / scale));
  const scaledDeterminant = dot(scaled[0], cross(scaled[1], scaled[2]));
  const volume = scaledDeterminant * scale * scale * scale;
  if (!Number.isFinite(volume) || scaledDeterminant <= 0 || volume < MIN_CELL_VOLUME || volume > MAX_CELL_VOLUME) {
    reject('right-handed cell volume');
  }

  let cell;
  try { cell = validateCell(vectors); }
  catch { reject('cell geometry'); }
  if (cell.lengths.some(length => !Number.isFinite(length) || length < MIN_CELL_EDGE || length > MAX_CELL_EDGE)) {
    reject('cell edge length');
  }

  const reciprocalRows = [
    cross(scaled[1], scaled[2]).map(value => value / scaledDeterminant),
    cross(scaled[2], scaled[0]).map(value => value / scaledDeterminant),
    cross(scaled[0], scaled[1]).map(value => value / scaledDeterminant),
  ];
  const directRows = [0, 1, 2].map(axis => scaled.map(vector => vector[axis]));
  const condition = infinityNorm(directRows) * infinityNorm(reciprocalRows);
  if (!Number.isFinite(condition) || condition > MAX_CELL_CONDITION) reject('cell conditioning');

  const normalized = Object.create(null);
  for (let index = 0; index < VECTOR_KEYS.length; index++) normalized[VECTOR_KEYS[index]] = [...cell.vectors[index]];
  return { vectors: normalized, volume };
}

function normalizeIndices(rawIndices) {
  const indices = snapshotDenseArray(rawIndices, 3, 3, 3, 'millerIndices');
  if (!indices.every(value => Number.isSafeInteger(value) && Math.abs(value) <= MAX_INDEX)) reject('millerIndices');
  return indices.map(value => Object.is(value, -0) ? 0 : value);
}

function normalizeSites(rawSites) {
  const sites = snapshotDenseArray(rawSites, null, 1, MAX_SITES, 'fractionalSites');
  const labels = new Set();
  return sites.map((rawSite, index) => {
    const site = snapshotRecord(rawSite, SITE_KEYS, `fractional site ${index + 1}`);
    if (typeof site.label !== 'string' || !/^[A-Za-z0-9._-]{1,20}$/u.test(site.label) || labels.has(site.label)) {
      reject('fractional site label');
    }
    labels.add(site.label);
    const fractionalCoordinates = snapshotDenseArray(site.fractionalCoordinates, 3, 3, 3, 'fractionalCoordinates');
    if (!finiteVector(fractionalCoordinates)
      || fractionalCoordinates.some(value => value < 0 || value >= MAX_SITE_COORDINATE)) reject('fractionalCoordinates');
    if (typeof site.weightReduced !== 'number' || !Number.isFinite(site.weightReduced)
      || Math.abs(site.weightReduced) > MAX_WEIGHT) reject('weightReduced');
    return {
      label: site.label,
      fractionalCoordinates: fractionalCoordinates.map(value => Object.is(value, -0) ? 0 : value),
      weightReduced: Object.is(site.weightReduced, -0) ? 0 : site.weightReduced,
    };
  });
}

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

export function validateFirstPartyFractionalPhaseSumInput(untrustedInput) {
  const input = snapshotRecord(untrustedInput, REQUEST_KEYS, 'request');
  const lattice = normalizeCell(input.latticeVectorsAngstrom);
  const millerIndices = normalizeIndices(input.millerIndices);
  const fractionalSites = normalizeSites(input.fractionalSites);
  const normalized = {
    latticeVectorsAngstrom: lattice.vectors,
    millerIndices,
    fractionalSites,
  };
  const encoded = JSON.stringify(normalized);
  if (typeof encoded !== 'string') reject('serialized request');
  return deepFreeze(normalized);
}

export const FirstPartyFractionalPhaseSumInputLimits = Object.freeze({
  exactRequestKeys: REQUEST_KEYS,
  exactVectorKeys: VECTOR_KEYS,
  exactSiteKeys: SITE_KEYS,
  maximumAbsoluteCellComponentAngstrom: MAX_CELL_COMPONENT,
  minimumDirectVectorLengthAngstrom: MIN_CELL_EDGE,
  maximumDirectVectorLengthAngstrom: MAX_CELL_EDGE,
  minimumCellVolumeAngstrom3: MIN_CELL_VOLUME,
  maximumCellVolumeAngstrom3: MAX_CELL_VOLUME,
  maximumConditionInfinity: MAX_CELL_CONDITION,
  minimumSites: 1,
  maximumSites: MAX_SITES,
  fractionalCoordinateMinimum: 0,
  fractionalCoordinateMaximumExclusive: MAX_SITE_COORDINATE,
  maximumAbsoluteWeightReduced: MAX_WEIGHT,
  maximumAbsoluteIndex: MAX_INDEX,
  maximumOutputCoordinateAngstrom: MAX_SCENE_COMPONENT,
});
