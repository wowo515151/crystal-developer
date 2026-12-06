export function validateOpenMMLjInput(value) {
  const keys = ['separationAngstrom', 'sigmaNm', 'epsilonKjMol'];
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== keys.length
    || keys.some(key => !Object.hasOwn(value, key))) throw new TypeError(`OpenMM request must contain exactly: ${keys.join(', ')}.`);
  for (const [name, number, min, max] of [
    ['separationAngstrom', value.separationAngstrom, 3.1, 8],
    ['sigmaNm', value.sigmaNm, 0.15, 0.8],
    ['epsilonKjMol', value.epsilonKjMol, 0.05, 10],
  ]) if (typeof number !== 'number' || !Number.isFinite(number) || number < min || number > max) {
    throw new RangeError(`${name} must be finite and within [${min}, ${max}].`);
  }
  if (value.separationAngstrom / 10 < 0.55 * value.sigmaNm) throw new RangeError('Separation is too short for the bounded OpenMM request.');
  return { separationAngstrom: value.separationAngstrom, sigmaNm: value.sigmaNm, epsilonKjMol: value.epsilonKjMol };
}

export function validateOpenMMVersion(value) {
  if (typeof value !== 'string' || !/^8\.2(?:\.0)?$/u.test(value)) {
    throw new TypeError(`Expected OpenMM 8.2 or 8.2.0; runtime reports ${String(value).slice(0, 40)}.`);
  }
  return value;
}

export function pairPositionsAngstrom(separationAngstrom) {
  return [-separationAngstrom / 2, 0, 0, separationAngstrom / 2, 0, 0];
}

export function analyticLennardJones(request) {
  const rNm = request.separationAngstrom / 10, ratio6 = (request.sigmaNm / rNm) ** 6, ratio12 = ratio6 * ratio6;
  return { energyKjMol: 4 * request.epsilonKjMol * (ratio12 - ratio6),
    forceRightXKjMolNm: 24 * request.epsilonKjMol / rNm * (2 * ratio12 - ratio6) };
}

export function openmmLJBridgeArrays(untrusted) {
  const request = validateOpenMMLjInput(untrusted);
  return [
    new Float64Array([1, 1]), new Float64Array(pairPositionsAngstrom(request.separationAngstrom)),
    new Int32Array(), new Int32Array(), new Float64Array(),
    new Int32Array(), new Int32Array(), new Float64Array(), new Float64Array(),
    new Int32Array(), new Int32Array(), new Int32Array(), new Float64Array(), new Float64Array(),
    new Int32Array(), new Int32Array(), new Int32Array(), new Int32Array(), new Int32Array(), new Float64Array(), new Float64Array(),
    new Float64Array([0, 0]), new Float64Array([request.sigmaNm, request.sigmaNm]), new Float64Array([request.epsilonKjMol, request.epsilonKjMol]),
    new Int32Array(), new Int32Array(), new Float64Array(), new Float64Array(), new Float64Array(),
    new Float64Array(), new Float64Array(),
  ];
}

export function openmmLJInitializeArguments(p) {
  if (!Array.isArray(p) || p.length !== 31) throw new TypeError('OpenMM bridge requires the reviewed 31-pointer layout.');
  return [2, p[0], p[1], 0, p[2], p[3], p[4], 0, p[5], p[6], p[7], p[8],
    0, p[9], p[10], p[11], p[12], p[13], 0, p[14], p[15], p[16], p[17], p[18], p[19], p[20],
    p[21], p[22], p[23], 0, p[24], p[25], p[26], p[27], p[28], 0, p[29], p[30], 0.001, 0];
}
