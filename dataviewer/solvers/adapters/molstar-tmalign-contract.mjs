const MAX_POINTS = 64;
const MAX_COORDINATE_ANGSTROM = 200;
const MAX_INPUT_CHARS = 64_000;
const INPUT_KEYS = Object.freeze(['referenceCoordinatesAngstrom', 'movingCoordinatesAngstrom']);

function fail(message) { throw new TypeError(message); }

function plainDataRecord(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) fail('Input must be a plain JSON object.');
  const keys = Reflect.ownKeys(value);
  if (keys.length !== INPUT_KEYS.length || keys.some(key => typeof key !== 'string' || !INPUT_KEYS.includes(key))) {
    fail('Input must contain exactly referenceCoordinatesAngstrom and movingCoordinatesAngstrom.');
  }
  const output = {};
  for (const key of INPUT_KEYS) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== true) fail('Input must contain enumerable data fields only.');
    output[key] = descriptor.value;
  }
  return output;
}

function points(value, label) {
  if (!Array.isArray(value) || value.length < 3 || value.length > MAX_POINTS) {
    throw new RangeError(`${label} must contain 3–${MAX_POINTS} ordered C-alpha coordinate triples.`);
  }
  const copy = new Array(value.length);
  for (let i = 0; i < value.length; i += 1) {
    const point = Object.getOwnPropertyDescriptor(value, String(i))?.value;
    if (!Array.isArray(point) || point.length !== 3) fail(`${label}[${i}] must be a coordinate triple.`);
    if (Reflect.ownKeys(point).length !== 4 || Reflect.ownKeys(point).some(key => key !== 'length' && !['0', '1', '2'].includes(key))) {
      fail(`${label}[${i}] must be a dense coordinate triple.`);
    }
    const xyz = new Array(3);
    for (let axis = 0; axis < 3; axis += 1) {
      const component = Object.getOwnPropertyDescriptor(point, String(axis))?.value;
      if (typeof component !== 'number' || !Number.isFinite(component) || Math.abs(component) > MAX_COORDINATE_ANGSTROM) {
        throw new RangeError(`${label}[${i}] coordinates must be finite and within ±${MAX_COORDINATE_ANGSTROM} Å.`);
      }
      xyz[axis] = component;
    }
    copy[i] = Object.freeze(xyz);
  }
  if (Reflect.ownKeys(value).length !== value.length + 1
    || Reflect.ownKeys(value).some(key => key !== 'length' && !/^(0|[1-9]\d*)$/u.test(String(key)))) {
    fail(`${label} must be a dense coordinate array without extra fields.`);
  }
  return Object.freeze(copy);
}

export function validateMolstarTMAlignInput(value) {
  const raw = plainDataRecord(value);
  const request = {
    referenceCoordinatesAngstrom: points(raw.referenceCoordinatesAngstrom, 'referenceCoordinatesAngstrom'),
    movingCoordinatesAngstrom: points(raw.movingCoordinatesAngstrom, 'movingCoordinatesAngstrom'),
  };
  let encoded;
  try { encoded = JSON.stringify(request); } catch { fail('Input could not be serialized as bounded JSON.'); }
  if (typeof encoded !== 'string' || encoded.length > MAX_INPUT_CHARS) throw new RangeError(`Input must be at most ${MAX_INPUT_CHARS} JSON characters.`);
  return Object.freeze(request);
}

function integerVector(value, label, alignedLength, pointCount) {
  const typed = ArrayBuffer.isView(value) && !(value instanceof DataView);
  if ((!Array.isArray(value) && !typed) || value.length !== alignedLength) {
    throw new TypeError(`${label} must have exactly alignedLength entries; gapped or unknown alignment layouts are unsupported.`);
  }
  const copy = Array.from(value);
  if (!copy.every(Number.isSafeInteger) || copy.some(index => index < 0 || index >= pointCount)) {
    throw new RangeError(`${label} contains a missing or out-of-range coordinate index; sentinel semantics are unsupported.`);
  }
  if (new Set(copy).size !== copy.length) throw new RangeError(`${label} must map each submitted point at most once.`);
  return copy;
}

export function validateMolstarTMAlignPairs(raw, referenceCount, movingCount) {
  if (!raw || !Number.isSafeInteger(raw.alignedLength) || raw.alignedLength < 1
    || raw.alignedLength > Math.min(referenceCount, movingCount)) {
    throw new RangeError('TM-align alignedLength is outside the submitted coordinate counts.');
  }
  const alignmentA = integerVector(raw.alignmentA, 'alignmentA', raw.alignedLength, referenceCount);
  const alignmentB = integerVector(raw.alignmentB, 'alignmentB', raw.alignedLength, movingCount);
  return Object.freeze(alignmentA.map((index, column) => Object.freeze([index, alignmentB[column]])));
}

export const molstarTMAlignLimits = Object.freeze({
  minimumPointsPerTrace: 3,
  maximumPointsPerTrace: MAX_POINTS,
  maximumCoordinateAngstrom: MAX_COORDINATE_ANGSTROM,
  maximumInputCharacters: MAX_INPUT_CHARS,
  workerDeadlineMs: 30_000,
});
