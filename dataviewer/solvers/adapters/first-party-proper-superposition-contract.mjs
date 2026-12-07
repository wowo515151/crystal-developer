const REQUIRED_KEYS = [
  'name',
  'sourceCoordinatesAngstrom',
  'targetCoordinatesAngstrom',
  'siteLabels',
];
const MAX_INPUT_CHARS = 32_000;
const MIN_SITES = 3;
const MAX_SITES = 64;
const MAX_COORDINATE_ANGSTROM = 200;

function isDenseArray(value, length) {
  return Array.isArray(value) && value.length === length
    && Object.keys(value).length === length
    && Array.from({ length }, (_, index) => Object.hasOwn(value, index)).every(Boolean);
}

export function validateFirstPartyProperSuperpositionInput(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new TypeError('Proper-superposition input must be a plain JSON object.');
  }
  const keys = Reflect.ownKeys(value);
  if (keys.length !== REQUIRED_KEYS.length
    || REQUIRED_KEYS.some(key => !Object.hasOwn(value, key))
    || keys.some(key => typeof key !== 'string' || !REQUIRED_KEYS.includes(key))) {
    throw new TypeError(`Proper-superposition input must contain exactly: ${REQUIRED_KEYS.join(', ')}.`);
  }
  let encoded;
  try { encoded = JSON.stringify(value); }
  catch { throw new TypeError('Proper-superposition input must be JSON-serializable.'); }
  if (typeof encoded !== 'string' || encoded.length > MAX_INPUT_CHARS) {
    throw new RangeError(`Proper-superposition input must be at most ${MAX_INPUT_CHARS} characters.`);
  }
  if (typeof value.name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,47}$/u.test(value.name)) {
    throw new TypeError('Name must contain 1–48 ASCII letters, digits, spaces, periods, underscores, or hyphens and start with a letter or digit.');
  }

  const source = value.sourceCoordinatesAngstrom;
  const target = value.targetCoordinatesAngstrom;
  const count = Array.isArray(source) ? source.length : 0;
  if (count < MIN_SITES || count > MAX_SITES
    || !isDenseArray(source, count) || !isDenseArray(target, count)) {
    throw new RangeError(`Provide ${MIN_SITES}–${MAX_SITES} paired coordinate triples.`);
  }
  for (const [label, points] of [['Source', source], ['Target', target]]) {
    for (let index = 0; index < count; index++) {
      const point = points[index];
      if (!isDenseArray(point, 3) || point.some(value => typeof value !== 'number'
        || !Number.isFinite(value) || Math.abs(value) > MAX_COORDINATE_ANGSTROM)) {
        throw new RangeError(`${label} coordinates must be dense, finite triples within ±${MAX_COORDINATE_ANGSTROM} Å.`);
      }
    }
  }
  const labels = value.siteLabels;
  if (!isDenseArray(labels, count) || !labels.every(label => typeof label === 'string'
    && /^[A-Za-z0-9._-]{1,20}$/u.test(label))) {
    throw new TypeError(`Provide one 1–20 character compact ASCII site label per paired site.`);
  }
  if (new Set(labels).size !== count) throw new RangeError('Site labels must be unique.');

  return {
    name: value.name,
    sourceCoordinatesAngstrom: source.map(point => [...point]),
    targetCoordinatesAngstrom: target.map(point => [...point]),
    siteLabels: [...labels],
  };
}
