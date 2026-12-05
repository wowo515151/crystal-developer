export function validateRequest(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Request must be a JSON object.');
  const keys = ['separationAngstrom', 'sigmaNm', 'epsilonKjMol'];
  if (Object.keys(value).length !== keys.length || keys.some(key => !Object.hasOwn(value, key))) throw new TypeError(`Request must contain exactly: ${keys.join(', ')}.`);
  const bounds = [
    ['separationAngstrom', value.separationAngstrom, 3.1, 8],
    ['sigmaNm', value.sigmaNm, 0.15, 0.8],
    ['epsilonKjMol', value.epsilonKjMol, 0.05, 10],
  ];
  for (const [name, number, min, max] of bounds) {
    if (typeof number !== 'number' || !Number.isFinite(number) || number < min || number > max) throw new RangeError(`${name} must be finite and within [${min}, ${max}].`);
  }
  if (value.separationAngstrom / 10 < 0.55 * value.sigmaNm) throw new RangeError('The separation is too short for this bounded pilot input.');
  return { separationAngstrom: value.separationAngstrom, sigmaNm: value.sigmaNm, epsilonKjMol: value.epsilonKjMol };
}

export function pairPositionsAngstrom(separationAngstrom) {
  if (typeof separationAngstrom !== 'number' || !Number.isFinite(separationAngstrom)) throw new TypeError('Separation must be a finite number.');
  return [-separationAngstrom / 2, 0, 0, separationAngstrom / 2, 0, 0];
}

export function analyticLennardJones({ separationAngstrom, sigmaNm, epsilonKjMol }) {
  const rNm = separationAngstrom / 10;
  const sigmaOverR = sigmaNm / rNm;
  const sixth = sigmaOverR ** 6;
  const twelfth = sixth * sixth;
  return {
    energyKjMol: 4 * epsilonKjMol * (twelfth - sixth),
    forceRightXKjMolNm: 24 * epsilonKjMol / rNm * (2 * twelfth - sixth),
  };
}
