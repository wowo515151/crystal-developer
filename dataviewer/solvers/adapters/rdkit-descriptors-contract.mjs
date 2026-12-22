const MAX_MOL_BLOCK_BYTES = 12_000;
const MAX_ATOMS = 24;
const MAX_BONDS = 32;
const ELEMENTS = new Set(['H', 'C', 'N', 'O', 'F', 'P', 'S', 'Cl']);
const MAX_COORDINATE_ANGSTROM = 25;

function ownStringField(object, field) {
  if (!object || typeof object !== 'object' || Array.isArray(object)) throw new TypeError('Input must be one JSON object.');
  const prototype = Object.getPrototypeOf(object);
  if (prototype !== Object.prototype && prototype !== null) throw new TypeError('Input must be a plain JSON object.');
  const keys = Reflect.ownKeys(object);
  if (keys.length !== 1 || keys[0] !== field) throw new TypeError(`Input must contain exactly one field: ${field}.`);
  const descriptor = Object.getOwnPropertyDescriptor(object, field);
  if (!descriptor || !Object.hasOwn(descriptor, 'value') || typeof descriptor.value !== 'string') {
    throw new TypeError(`${field} must be an own JSON string value.`);
  }
  return descriptor.value;
}

function parseFixedDecimalInteger(field, label) {
  if (!/^ *[0-9]{1,3}$/u.test(field)) throw new TypeError(`${label} must be a width-three decimal integer field.`);
  return Number(field.trim());
}

// CTfile Formats 2020, chapter 6: blank numeric fields represent zero.
// Only use this for optional fields whose nonzero values are still rejected.
function optionalZero(field, label) {
  return field.trim() === '' ? 0 : parseFixedDecimalInteger(field, label);
}

function parseCount(field, label, minimum, maximum) {
  const count = parseFixedDecimalInteger(field, `V2000 ${label} count`);
  if (!Number.isInteger(count) || count < minimum || count > maximum) {
    throw new RangeError(`V2000 ${label} count must be ${minimum}–${maximum}.`);
  }
  return count;
}

function finiteCoordinate(value, label) {
  if (value.length !== 10 || !/^ *[+-]?(?:[0-9]{1,5})\.[0-9]{4}$/u.test(value)) {
    throw new TypeError(`${label} must be a width-ten V2000 F10.4 coordinate.`);
  }
  const coordinate = Number(value);
  if (!Number.isFinite(coordinate) || Math.abs(coordinate) > MAX_COORDINATE_ANGSTROM) {
    throw new RangeError(`${label} must be finite and within ±${MAX_COORDINATE_ANGSTROM} Å.`);
  }
  return coordinate;
}

export function validateRDKitDescriptorInput(input) {
  const molBlock = ownStringField(input, 'molBlock');
  const bytes = new TextEncoder().encode(molBlock).byteLength;
  if (!bytes || bytes > MAX_MOL_BLOCK_BYTES) throw new RangeError(`MOL block must be 1–${MAX_MOL_BLOCK_BYTES} UTF-8 bytes.`);
  if (molBlock.includes('\0') || /(^|[^\r])\r(?!\n)/u.test(molBlock)) throw new TypeError('MOL block contains a forbidden control character or bare carriage return.');

  const lines = molBlock.split(/\r?\n/u);
  if (lines.at(-1) === '') lines.pop();
  if (lines.length < 6 || lines.some(line => line.length > 120 || /[^\x20-\x7e]/u.test(line))) {
    throw new TypeError('MOL block must contain bounded printable ASCII V2000 records.');
  }
  // CTfile Formats, V2000 Header Block: the dimensional code occupies columns
  // 21–22 and can directly follow the date/time. Retain the existing authored
  // whitespace-delimited form as well. Neither form substitutes for coordinates.
  const dimensionField = lines[1].slice(20, 22);
  // A populated fixed field is authoritative. A stray token cannot override it.
  const explicit3D = dimensionField.trim() ? dimensionField === '3D' : /(?:^|\s)3D(?:\s|$)/u.test(lines[1]);
  if (lines.slice(0, 3).some(line => line.length > 80) || !explicit3D) {
    throw new TypeError('MOL block must have three bounded headers and an explicit 3D marker.');
  }

  const countsLine = lines[3];
  if (countsLine.length !== 39 || countsLine.slice(33) !== ' V2000'
      || [6, 9, 12, 15, 18, 21, 24, 27].some(start => optionalZero(countsLine.slice(start, start + 3), 'V2000 reserved count field') !== 0)
      || !['', '0', '999'].includes(countsLine.slice(30, 33).trim())) {
    throw new TypeError('MOL block requires one reduced fixed-width V2000 counts line without extra property lists.');
  }
  const atomCount = parseCount(countsLine.slice(0, 3), 'atom', 1, MAX_ATOMS);
  const bondCount = parseCount(countsLine.slice(3, 6), 'bond', 0, MAX_BONDS);
  const endIndex = 4 + atomCount + bondCount;
  if (lines.length !== endIndex + 1 || lines[endIndex] !== 'M  END') {
    throw new TypeError('MOL block must contain exactly the declared atom/bond records and one M  END with no trailing data.');
  }

  const atoms = [];
  for (let index = 0; index < atomCount; index++) {
    const line = lines[4 + index];
    if (line.length !== 69 || line[30] !== ' ' || !['', '0'].includes(line.slice(34, 36).trim())) {
      throw new TypeError(`V2000 atom ${index + 1} must use the reduced fixed-width atom record.`);
    }
    for (let field = 0; field < 11; field++) {
      if (optionalZero(line.slice(36 + field * 3, 39 + field * 3), `V2000 atom ${index + 1} property field ${field + 1}`) !== 0) {
        throw new TypeError(`V2000 atom ${index + 1} has unsupported charge, isotope, radical, stereo, or atom properties.`);
      }
    }
    const coordinates = [line.slice(0, 10), line.slice(10, 20), line.slice(20, 30)]
      .map((value, axis) => finiteCoordinate(value, `Atom ${index + 1} ${'XYZ'[axis]}`));
    const symbolField = line.slice(31, 34);
    const element = symbolField.trim();
    if (!ELEMENTS.has(element) || symbolField !== `${element}${' '.repeat(3 - element.length)}`) {
      throw new TypeError(`V2000 atom ${index + 1} has an unsupported or malformed fixed-width element field.`);
    }
    atoms.push({ element, coordinates });
  }

  const seenBonds = new Set();
  const bonds = [];
  for (let index = 0; index < bondCount; index++) {
    const line = lines[4 + atomCount + index];
    if (line.length !== 12 && line.length !== 21) throw new TypeError(`V2000 bond ${index + 1} must contain four or seven width-three fields.`);
    if (line.length === 21) for (const start of [12, 15, 18]) {
      if (optionalZero(line.slice(start, start + 3), `V2000 bond ${index + 1} property field`) !== 0) {
        throw new TypeError(`V2000 bond ${index + 1} has unsupported topology or reaction properties.`);
      }
    }
    const fields = [line.slice(0, 3), line.slice(3, 6), line.slice(6, 9), line.slice(9, 12)];
    const [first, second, order] = fields.slice(0, 3).map((field, fieldIndex) => parseFixedDecimalInteger(field, `V2000 bond ${index + 1} field ${fieldIndex + 1}`));
    const stereo = optionalZero(fields[3], `V2000 bond ${index + 1} stereo field`);
    if (!Number.isInteger(first) || !Number.isInteger(second) || first < 1 || second < 1 || first > atomCount || second > atomCount || first === second) {
      throw new RangeError(`V2000 bond ${index + 1} has invalid atom indices.`);
    }
    if (![1, 2, 3].includes(order) || stereo !== 0) throw new TypeError(`V2000 bond ${index + 1} has unsupported order or stereo.`);
    const key = [Math.min(first, second), Math.max(first, second)].join(':');
    if (seenBonds.has(key)) throw new TypeError('V2000 MOL block contains a duplicate bond.');
    seenBonds.add(key); bonds.push({ first, second, order });
  }

  return Object.freeze({ molBlock, byteLength: bytes, atomCount, bondCount, atoms, bonds });
}

export const RDKitDescriptorLimits = Object.freeze({
  molBlockUTF8BytesMax: MAX_MOL_BLOCK_BYTES,
  atomCountMin: 1,
  atomCountMax: MAX_ATOMS,
  bondCountMax: MAX_BONDS,
  elements: Object.freeze([...ELEMENTS]),
  coordinateAngstromMin: -MAX_COORDINATE_ANGSTROM,
  coordinateAngstromMax: MAX_COORDINATE_ANGSTROM,
  workerRequestDeadlineMs: 15_000,
});
