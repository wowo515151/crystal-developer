const REQUIRED_KEYS = Object.freeze([
  'name', 'coordinatesAngstrom', 'siteLabels', 'vertexClasses', 'edges',
]);
const MAX_INPUT_CHARS = 16_384;
const MIN_VERTICES = 2;
const MAX_VERTICES = 8;
const MAX_COORDINATE_ANGSTROM = 20;
const MAX_CLASS_ID = 7;
const MAX_EDGES = MAX_VERTICES * (MAX_VERTICES - 1) / 2;
const NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,47}$/u;
const LABEL_PATTERN = /^[A-Za-z0-9._-]{1,20}$/u;

function fullMatch(pattern, value) {
  const match = pattern.exec(value);
  return match !== null && match[0] === value;
}

function isPlainRecord(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function readDenseArray(value, expectedLength) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) return null;
  const lengthDescriptor = Object.getOwnPropertyDescriptor(value, 'length');
  if (!lengthDescriptor || !Object.hasOwn(lengthDescriptor, 'value') || lengthDescriptor.enumerable
    || !Number.isSafeInteger(lengthDescriptor.value) || lengthDescriptor.value !== expectedLength) return null;
  const keys = Reflect.ownKeys(value);
  if (keys.length !== expectedLength + 1 || !keys.includes('length')) return null;
  const copy = new Array(expectedLength);
  for (let index = 0; index < expectedLength; index += 1) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (!descriptor || !Object.hasOwn(descriptor, 'value') || !descriptor.enumerable) return null;
    copy[index] = descriptor.value;
  }
  return copy;
}

function inertArray(values) {
  const copy = new Array(values.length);
  for (let index = 0; index < values.length; index += 1) copy[index] = values[index];
  Object.defineProperty(copy, 'toJSON', { value: undefined, enumerable: false });
  return copy;
}

function readExactRecord(value) {
  if (!isPlainRecord(value)) throw new TypeError('Graph automorphism input must be a plain JSON object.');
  const keys = Reflect.ownKeys(value);
  if (keys.length !== REQUIRED_KEYS.length
    || keys.some(key => typeof key !== 'string' || !REQUIRED_KEYS.includes(key))) {
    throw new TypeError(`Graph automorphism input must contain exactly ${REQUIRED_KEYS.join(', ')}.`);
  }
  const copied = Object.create(null);
  for (const key of REQUIRED_KEYS) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.hasOwn(descriptor, 'value') || !descriptor.enumerable) {
      throw new TypeError('Graph automorphism input fields must be enumerable data properties.');
    }
    copied[key] = descriptor.value;
  }
  return copied;
}

function requireArray(value, count, name) {
  const result = readDenseArray(value, count);
  if (!result) throw new TypeError(`Graph automorphism ${name} must be a dense ordinary array with no extra properties.`);
  return result;
}

function makeInertSerializationCopy(input) {
  const record = Object.create(null);
  record.name = input.name;
  record.coordinatesAngstrom = inertArray(input.coordinatesAngstrom.map(inertArray));
  record.siteLabels = inertArray(input.siteLabels);
  record.vertexClasses = inertArray(input.vertexClasses);
  record.edges = inertArray(input.edges.map(inertArray));
  return record;
}

export function validateFirstPartyGraphAutomorphismInput(value) {
  const raw = readExactRecord(value);
  if (typeof raw.name !== 'string' || !fullMatch(NAME_PATTERN, raw.name)) {
    throw new TypeError('Graph automorphism name must be 1-48 ASCII letters, digits, spaces, periods, underscores, or hyphens and start with a letter or digit.');
  }

  const vertexCount = Array.isArray(raw.coordinatesAngstrom)
    ? Object.getOwnPropertyDescriptor(raw.coordinatesAngstrom, 'length')?.value : 0;
  if (!Number.isSafeInteger(vertexCount) || vertexCount < MIN_VERTICES || vertexCount > MAX_VERTICES) {
    throw new RangeError(`Graph automorphism must provide ${MIN_VERTICES}-${MAX_VERTICES} vertices with dense coordinate triples.`);
  }
  const rawCoordinates = requireArray(raw.coordinatesAngstrom, vertexCount, 'coordinatesAngstrom');
  const coordinatesAngstrom = new Array(vertexCount);
  for (let vertex = 0; vertex < vertexCount; vertex += 1) {
    const point = readDenseArray(rawCoordinates[vertex], 3);
    if (!point) throw new TypeError('Graph automorphism coordinatesAngstrom must contain dense ordinary triples.');
    for (let axis = 0; axis < 3; axis += 1) {
      if (typeof point[axis] !== 'number' || !Number.isFinite(point[axis])
        || Math.abs(point[axis]) > MAX_COORDINATE_ANGSTROM) {
        throw new RangeError(`Graph automorphism coordinates must be finite triples within +/-${MAX_COORDINATE_ANGSTROM} Angstrom.`);
      }
      if (point[axis] === 0) point[axis] = 0;
    }
    coordinatesAngstrom[vertex] = point;
  }

  const siteLabels = requireArray(raw.siteLabels, vertexCount, 'siteLabels');
  if (!siteLabels.every(label => typeof label === 'string' && fullMatch(LABEL_PATTERN, label))) {
    throw new TypeError('Graph automorphism siteLabels must be compact 1-20 character ASCII labels, one per vertex.');
  }
  if (new Set(siteLabels).size !== vertexCount) throw new RangeError('Graph automorphism siteLabels must be unique.');

  const vertexClasses = requireArray(raw.vertexClasses, vertexCount, 'vertexClasses');
  if (!vertexClasses.every(classId => Number.isSafeInteger(classId) && classId >= 0 && classId <= MAX_CLASS_ID)) {
    throw new RangeError(`Graph automorphism vertexClasses must be integer class IDs in [0, ${MAX_CLASS_ID}].`);
  }

  const edgeCount = Array.isArray(raw.edges)
    ? Object.getOwnPropertyDescriptor(raw.edges, 'length')?.value : -1;
  if (!Number.isSafeInteger(edgeCount) || edgeCount < 0 || edgeCount > MAX_EDGES) {
    throw new RangeError(`Graph automorphism edges must contain 0-${MAX_EDGES} pairs.`);
  }
  const rawEdges = requireArray(raw.edges, edgeCount, 'edges');
  const edges = new Array(edgeCount);
  const seen = new Set();
  for (let edgeIndex = 0; edgeIndex < edgeCount; edgeIndex += 1) {
    const pair = readDenseArray(rawEdges[edgeIndex], 2);
    if (!pair || !pair.every(Number.isSafeInteger)) {
      throw new TypeError('Graph automorphism each edge must be a dense pair of safe integer indices.');
    }
    const [first, second] = pair;
    if (first < 0 || second < 0 || first >= vertexCount || second >= vertexCount || first === second) {
      throw new RangeError('Graph automorphism edge indices must be distinct and within the supplied site list.');
    }
    if (first > second) throw new RangeError('Graph automorphism edge endpoints must be in ascending order.');
    const key = `${first}:${second}`;
    if (seen.has(key)) throw new RangeError('Graph automorphism edges must be unique regardless of endpoint order.');
    seen.add(key);
    edges[edgeIndex] = [first, second];
  }

  const sanitized = {
    name: raw.name,
    coordinatesAngstrom,
    siteLabels: [...siteLabels],
    vertexClasses: [...vertexClasses],
    edges,
  };
  let encoded;
  try { encoded = JSON.stringify(makeInertSerializationCopy(sanitized)); }
  catch { throw new TypeError('Graph automorphism sanitized input could not be serialized.'); }
  if (typeof encoded !== 'string' || encoded.length > MAX_INPUT_CHARS) {
    throw new RangeError(`Graph automorphism sanitized JSON must be no longer than ${MAX_INPUT_CHARS} characters.`);
  }
  return sanitized;
}

export const firstPartyGraphAutomorphismInputLimits = Object.freeze({
  maxInputChars: MAX_INPUT_CHARS,
  minVertices: MIN_VERTICES,
  maxVertices: MAX_VERTICES,
  maxCoordinateAngstrom: MAX_COORDINATE_ANGSTROM,
  maxClassId: MAX_CLASS_ID,
  maxEdges: MAX_EDGES,
});
