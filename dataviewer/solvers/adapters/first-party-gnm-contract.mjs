const REQUIRED_KEYS = ['name', 'coordinatesAngstrom', 'cutoffAngstrom', 'modeCount'];
const OPTIONAL_KEYS = ['correlationReferenceSite'];
const MAX_INPUT_CHARS = 32_000;

export function validateFirstPartyGNMInput(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('First-party GNM input must be a JSON object.');
  const keys = Object.keys(value);
  const hasCorrelationReference = Object.hasOwn(value, 'correlationReferenceSite');
  if (REQUIRED_KEYS.some(key => !Object.hasOwn(value, key))
    || keys.some(key => !REQUIRED_KEYS.includes(key) && !OPTIONAL_KEYS.includes(key))
    || keys.length !== REQUIRED_KEYS.length + (hasCorrelationReference ? 1 : 0)) {
    throw new TypeError(`First-party GNM input must contain exactly: ${REQUIRED_KEYS.join(', ')}${hasCorrelationReference ? ', correlationReferenceSite' : ''}.`);
  }
  if (JSON.stringify(value).length > MAX_INPUT_CHARS) throw new RangeError(`First-party GNM input must be at most ${MAX_INPUT_CHARS} characters.`);
  if (typeof value.name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,47}$/u.test(value.name)) {
    throw new TypeError('Name must contain 1–48 letters, digits, spaces, periods, underscores, or hyphens.');
  }
  const points = value.coordinatesAngstrom;
  if (!Array.isArray(points) || points.length < 2 || points.length > 64
    || !points.every((point, index) => Object.hasOwn(points, index) && Array.isArray(point) && point.length === 3
      && [0, 1, 2].every(axis => Object.hasOwn(point, axis) && typeof point[axis] === 'number'
        && Number.isFinite(point[axis]) && Math.abs(point[axis]) <= 1000))) {
    throw new RangeError('Provide 2–64 finite coordinate triples within ±1000 Å.');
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
  if (!Number.isSafeInteger(value.modeCount) || value.modeCount < 1 || value.modeCount >= points.length) {
    throw new RangeError('Mode count must be an integer from 1 to site count minus one.');
  }
  if (hasCorrelationReference && (!Number.isSafeInteger(value.correlationReferenceSite)
    || value.correlationReferenceSite < 1 || value.correlationReferenceSite > points.length)) {
    throw new RangeError('Correlation reference site must be an integer from 1 to site count.');
  }
  const normalized = {
    name: value.name,
    coordinatesAngstrom: points.map(point => [...point]),
    cutoffAngstrom: value.cutoffAngstrom,
    modeCount: value.modeCount,
  };
  if (hasCorrelationReference) normalized.correlationReferenceSite = value.correlationReferenceSite;
  return normalized;
}
