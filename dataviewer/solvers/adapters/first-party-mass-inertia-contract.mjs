const REQUIRED_KEYS = ['name', 'coordinatesAngstrom', 'massesDalton', 'siteLabels'];
const MAX_INPUT_CHARS = 32_000;
const MIN_SITES = 2;
const MAX_SITES = 64;
const MAX_COORDINATE_ANGSTROM = 200;
const MIN_MASS_DALTON = 0.001;
const MAX_MASS_DALTON = 10_000;
const MAX_TOTAL_MASS_DALTON = 640_000;

function isDenseArray(value, length) {
  return Array.isArray(value) && value.length === length
    && Object.keys(value).length === length
    && Array.from({ length }, (_, index) => Object.hasOwn(value, index)).every(Boolean);
}

export function validateFirstPartyMassInertiaInput(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new TypeError('Mass-inertia input must be a plain JSON object.');
  }
  const keys = Reflect.ownKeys(value);
  if (keys.length !== REQUIRED_KEYS.length
    || REQUIRED_KEYS.some(key => !Object.hasOwn(value, key))
    || keys.some(key => typeof key !== 'string' || !REQUIRED_KEYS.includes(key))) {
    throw new TypeError(`Mass-inertia input must contain exactly: ${REQUIRED_KEYS.join(', ')}.`);
  }
  let encoded;
  try { encoded = JSON.stringify(value); }
  catch { throw new TypeError('Mass-inertia input must be JSON-serializable.'); }
  if (typeof encoded !== 'string' || encoded.length > MAX_INPUT_CHARS) {
    throw new RangeError(`Mass-inertia input must be at most ${MAX_INPUT_CHARS} characters.`);
  }
  if (typeof value.name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,47}$/u.test(value.name)) {
    throw new TypeError('Name must contain 1–48 ASCII letters, digits, spaces, periods, underscores, or hyphens and start with a letter or digit.');
  }
  const coordinates = value.coordinatesAngstrom;
  const count = Array.isArray(coordinates) ? coordinates.length : 0;
  if (count < MIN_SITES || count > MAX_SITES || !isDenseArray(coordinates, count)) {
    throw new RangeError(`Provide ${MIN_SITES}–${MAX_SITES} sites with coordinate triples.`);
  }
  for (let index = 0; index < count; index++) {
    const point = coordinates[index];
    if (!isDenseArray(point, 3) || point.some(component => typeof component !== 'number'
      || !Number.isFinite(component) || Math.abs(component) > MAX_COORDINATE_ANGSTROM)) {
      throw new RangeError(`Coordinates must be dense finite triples within ±${MAX_COORDINATE_ANGSTROM} Å.`);
    }
  }
  const masses = value.massesDalton;
  if (!isDenseArray(masses, count) || !masses.every(mass => typeof mass === 'number'
    && Number.isFinite(mass) && mass >= MIN_MASS_DALTON && mass <= MAX_MASS_DALTON)) {
    throw new RangeError(`Provide one finite supplied mass per site in [${MIN_MASS_DALTON}, ${MAX_MASS_DALTON}] Da.`);
  }
  const totalMass = masses.reduce((sum, mass) => sum + mass, 0);
  if (!Number.isFinite(totalMass) || totalMass <= 0 || totalMass > MAX_TOTAL_MASS_DALTON) {
    throw new RangeError(`Total supplied mass must be positive and at most ${MAX_TOTAL_MASS_DALTON} Da.`);
  }
  const labels = value.siteLabels;
  if (!isDenseArray(labels, count) || !labels.every(label => typeof label === 'string'
    && /^[A-Za-z0-9._-]{1,20}$/u.test(label))) {
    throw new TypeError('Provide one compact 1–20 character ASCII label per site.');
  }
  if (new Set(labels).size !== count) throw new RangeError('Site labels must be unique.');
  return {
    name: value.name,
    coordinatesAngstrom: coordinates.map(point => [...point]),
    massesDalton: [...masses],
    siteLabels: [...labels],
  };
}
