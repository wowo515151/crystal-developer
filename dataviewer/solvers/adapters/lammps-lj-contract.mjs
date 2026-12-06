const KEYS = ['initialDistance', 'epsilon', 'sigma', 'cutoff', 'maxIterations'];

export function validateLammpsLJInput(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Input must be a JSON object.');
  const keys = Object.keys(value).sort();
  if (keys.length !== KEYS.length || KEYS.some(key => !Object.hasOwn(value, key))) {
    throw new TypeError(`Input must contain exactly: ${KEYS.join(', ')}.`);
  }
  for (const [name, minimum, maximum] of [
    ['initialDistance', 1.25, 2.25], ['epsilon', 0.5, 1.5], ['sigma', 0.75, 1.25], ['cutoff', 2.5, 3.5],
  ]) {
    const number = value[name];
    if (typeof number !== 'number' || !Number.isFinite(number) || number < minimum || number > maximum) {
      throw new RangeError(`${name} must be finite and within [${minimum}, ${maximum}].`);
    }
  }
  if (value.cutoff <= value.initialDistance) throw new RangeError('cutoff must exceed initialDistance.');
  if (!Number.isSafeInteger(value.maxIterations) || value.maxIterations < 100 || value.maxIterations > 5000) {
    throw new RangeError('maxIterations must be an integer from 100 to 5000.');
  }
  return Object.freeze({ ...value });
}

export function lennardJonesPairEnergy(distance, epsilon, sigma) {
  for (const [name, number] of Object.entries({ distance, epsilon, sigma })) {
    if (typeof number !== 'number' || !Number.isFinite(number) || number <= 0) throw new TypeError(`${name} must be a positive finite number.`);
  }
  const ratio6 = (sigma / distance) ** 6;
  const energy = 4 * epsilon * (ratio6 ** 2 - ratio6);
  if (!Number.isFinite(energy)) throw new RangeError('Analytic Lennard-Jones pair energy is outside the finite numeric range.');
  return energy;
}

export function expectedFloat32PairDistance(distance) {
  if (typeof distance !== 'number' || !Number.isFinite(distance)) throw new TypeError('Distance must be finite.');
  const left = Math.fround(4), right = Math.fround(4 + distance);
  return Math.abs(right - left);
}
