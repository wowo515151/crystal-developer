const REQUIRED_KEYS = ['name', 'coordinatesAngstrom', 'cutoffAngstrom', 'modeCount', 'springScale'];
const MAX_INPUT_CHARS = 32_000;

export function validateFirstPartyANMInput(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('First-party ANM input must be a JSON object.');
  if (Object.keys(value).length !== REQUIRED_KEYS.length || REQUIRED_KEYS.some(key => !Object.hasOwn(value, key))) {
    throw new TypeError(`First-party ANM input must contain exactly: ${REQUIRED_KEYS.join(', ')}.`);
  }
  if (JSON.stringify(value).length > MAX_INPUT_CHARS) throw new RangeError(`First-party ANM input must be at most ${MAX_INPUT_CHARS} characters.`);
  if (typeof value.name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,47}$/u.test(value.name)) {
    throw new TypeError('Name must contain 1–48 letters, digits, spaces, periods, underscores, or hyphens.');
  }
  const points = value.coordinatesAngstrom;
  if (!Array.isArray(points) || points.length < 4 || points.length > 20
    || !points.every((point, index) => Object.hasOwn(points, index) && Array.isArray(point) && point.length === 3
      && [0, 1, 2].every(axis => Object.hasOwn(point, axis) && typeof point[axis] === 'number'
        && Number.isFinite(point[axis]) && Math.abs(point[axis]) <= 1000))) {
    throw new RangeError('Provide 4–20 finite coordinate triples within ±1000 Å.');
  }
  for (let i = 0; i < points.length; i++) {
    for (let j = 0; j < i; j++) {
      if (Math.hypot(points[i][0] - points[j][0], points[i][1] - points[j][1], points[i][2] - points[j][2]) < 0.001) {
        throw new RangeError('Supplied sites must not coincide within 0.001 Å.');
      }
    }
  }
  if (typeof value.cutoffAngstrom !== 'number' || !Number.isFinite(value.cutoffAngstrom)
    || value.cutoffAngstrom <= 0 || value.cutoffAngstrom > 100) {
    throw new RangeError('Cutoff must be finite and within (0, 100] Å.');
  }
  if (!Number.isSafeInteger(value.modeCount) || value.modeCount < 1 || value.modeCount > 3 * points.length - 6) {
    throw new RangeError('Mode count must be an integer from 1 through 3N minus 6.');
  }
  if (typeof value.springScale !== 'number' || !Number.isFinite(value.springScale)
    || value.springScale < 1e-4 || value.springScale > 100) {
    throw new RangeError('springScale must be finite and within [1e-4, 100]; it is an arbitrary model scale.');
  }
  return {
    name: value.name,
    coordinatesAngstrom: points.map(point => [...point]),
    cutoffAngstrom: value.cutoffAngstrom,
    modeCount: value.modeCount,
    springScale: value.springScale,
  };
}
