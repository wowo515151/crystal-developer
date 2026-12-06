const REQUIRED_KEYS = ['name', 'squaredDistancesAngstrom2', 'siteLabels'];
const MAX_INPUT_CHARS = 32_000;
const MIN_SQUARED_DISTANCE = 1e-6;
const MAX_SQUARED_DISTANCE = 1e6;

function hasDenseIndices(value, length) {
  return Array.isArray(value) && value.length === length && Object.keys(value).length === length
    && Array.from({ length }, (_, index) => Object.hasOwn(value, index)).every(Boolean);
}

export function validateFirstPartyDistanceGeometryInput(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new TypeError('Distance-geometry input must be a plain JSON object.');
  }
  const keys = Reflect.ownKeys(value);
  if (keys.length !== REQUIRED_KEYS.length || REQUIRED_KEYS.some(key => !Object.hasOwn(value, key))
    || keys.some(key => typeof key !== 'string' || !REQUIRED_KEYS.includes(key))) {
    throw new TypeError(`Distance-geometry input must contain exactly: ${REQUIRED_KEYS.join(', ')}.`);
  }
  let encoded;
  try { encoded = JSON.stringify(value); }
  catch { throw new TypeError('Distance-geometry input must be JSON-serializable.'); }
  if (typeof encoded !== 'string' || encoded.length > MAX_INPUT_CHARS) {
    throw new RangeError(`Distance-geometry input must be at most ${MAX_INPUT_CHARS} characters.`);
  }
  if (typeof value.name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,79}$/u.test(value.name)) {
    throw new TypeError('Name must contain 1–80 ASCII letters, digits, spaces, periods, underscores, or hyphens and start with a letter or digit.');
  }
  const distances = value.squaredDistancesAngstrom2;
  const siteCount = Array.isArray(distances) ? distances.length : 0;
  if (siteCount < 2 || siteCount > 20 || !hasDenseIndices(distances, siteCount)) {
    throw new RangeError('Provide a complete squared-distance matrix for 2–20 sites.');
  }
  for (let row = 0; row < siteCount; row++) {
    if (!hasDenseIndices(distances[row], siteCount)) throw new TypeError('Squared-distance matrix must be a dense square matrix.');
    for (let col = 0; col < siteCount; col++) {
      const distanceSquared = distances[row][col];
      if (typeof distanceSquared !== 'number' || !Number.isFinite(distanceSquared)) {
        throw new TypeError('Squared-distance matrix entries must be finite numbers.');
      }
      if (row === col) {
        if (distanceSquared !== 0) throw new RangeError('Squared-distance matrix diagonal entries must be exactly zero.');
      } else if (distanceSquared < MIN_SQUARED_DISTANCE || distanceSquared > MAX_SQUARED_DISTANCE) {
        throw new RangeError('Off-diagonal squared distances must be within [1e-6, 1e6] Å².');
      }
    }
  }
  for (let row = 0; row < siteCount; row++) {
    for (let col = row + 1; col < siteCount; col++) {
      if (distances[row][col] !== distances[col][row]) {
        throw new RangeError('Squared-distance matrix must be exactly symmetric.');
      }
    }
  }
  const labels = value.siteLabels;
  if (!hasDenseIndices(labels, siteCount) || !labels.every(label => typeof label === 'string'
    && /^[A-Za-z0-9._-]{1,20}$/u.test(label))) {
    throw new TypeError('Provide one 1–20 character ASCII site label per site using letters, digits, periods, underscores, or hyphens.');
  }
  if (new Set(labels).size !== siteCount) throw new RangeError('Site labels must be unique.');
  return {
    name: value.name,
    squaredDistancesAngstrom2: distances.map(row => [...row]),
    siteLabels: [...labels],
  };
}
