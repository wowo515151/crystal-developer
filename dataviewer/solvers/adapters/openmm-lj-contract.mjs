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

function finiteNativeVector(value, length, label) {
  if (!Array.isArray(value) || value.length !== length
    || !Array.from({ length }, (_, index) => Object.hasOwn(value, index)
      && typeof value[index] === 'number' && Number.isFinite(value[index])).every(Boolean)) {
    throw new TypeError(`OpenMM LJ ${label} must contain exactly ${length} finite native values.`);
  }
  return [...value];
}

function ownNativeRecord(value, expectedKeys) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new TypeError('OpenMM LJ native output must be a plain data record.');
  }
  const keys = Reflect.ownKeys(value);
  if (keys.length !== expectedKeys.length || keys.some(key => typeof key !== 'string' || !expectedKeys.includes(key))) {
    throw new TypeError('OpenMM LJ native output contains unknown or missing fields.');
  }
  const copy = {};
  for (const key of expectedKeys) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== true) {
      throw new TypeError('OpenMM LJ native output must contain enumerable data fields only.');
    }
    copy[key] = descriptor.value;
  }
  return copy;
}

export function buildOpenMMLjResult(untrustedInput, untrustedNative) {
  const request = validateOpenMMLjInput(untrustedInput);
  const native = ownNativeRecord(untrustedNative, ['energyKjMol', 'positionsAngstrom', 'forcesKjMolNm', 'openmmVersion']);
  const energyKjMol = native.energyKjMol;
  if (typeof energyKjMol !== 'number' || !Number.isFinite(energyKjMol)) throw new TypeError('OpenMM LJ energy must be finite.');
  const positionsAngstrom = finiteNativeVector(native.positionsAngstrom, 6, 'positions');
  const forcesKjMolNm = finiteNativeVector(native.forcesKjMolNm, 6, 'forces');
  const openmmVersion = validateOpenMMVersion(native.openmmVersion);
  const expectedPositions = pairPositionsAngstrom(request.separationAngstrom);
  if (positionsAngstrom.some((value, index) => Math.abs(value - expectedPositions[index]) > 1e-8)) {
    throw new RangeError('OpenMM LJ native positions do not preserve the supplied single-point coordinates.');
  }
  const expected = analyticLennardJones(request);
  const residual = forcesKjMolNm[0] + forcesKjMolNm[3];
  const result = {
    summary: `OpenMM ${openmmVersion} Reference platform evaluated the explicit two-site Lennard-Jones system at the supplied geometry. Energy and force are compared with the analytic 12/6 equation; no molecular parameterization or geometry optimization is performed.`,
    metrics: [
      { label: 'OpenMM potential energy', value: energyKjMol, units: 'kJ/mol' },
      { label: 'Analytic LJ energy reference', value: expected.energyKjMol, units: 'kJ/mol' },
      { label: 'Energy residual', value: energyKjMol - expected.energyKjMol, units: 'kJ/mol' },
      { label: 'Force on left site, X', value: forcesKjMolNm[0], units: 'kJ/(mol nm)' },
      { label: 'Force on right site, X', value: forcesKjMolNm[3], units: 'kJ/(mol nm)' },
      { label: 'Analytic right-site X force', value: expected.forceRightXKjMolNm, units: 'kJ/(mol nm)' },
      { label: 'Equal-and-opposite force residual', value: residual, units: 'kJ/(mol nm)' },
      { label: 'Supplied site separation', value: request.separationAngstrom, units: 'angstrom' },
      { label: 'Site count', value: 2, units: 'generic LJ sites' },
    ],
    forceVectors: { units: 'kJ/(mol nm)', sites: [0, 1].map(siteIndex => ({
      siteIndex, siteLabel: `site-${siteIndex + 1}`, vector: forcesKjMolNm.slice(siteIndex * 3, siteIndex * 3 + 3),
    })) },
    network: {
      label: 'OpenMM two-site LJ input geometry',
      nodeCoordinatesAngstrom: [positionsAngstrom.slice(0, 3), positionsAngstrom.slice(3, 6)],
      nodeLabels: ['site-1', 'site-2'], edges: [[0, 1]], nodeValues: null,
      edgeMeaning: 'modeled nonbonded LJ pair interaction; the line is not a chemical bond',
    },
    provenance: {
      engine: 'OpenMM', version: openmmVersion, openmmVersion, platform: 'Reference', license: 'OpenMM MIT; Molarium Apache-2.0 notices included',
      source: 'https://github.com/rafwiewiora/molarium/blob/f362735706a3455ab37f2a16d94acf9cbbccdc2e/openmm/molarium_openmm.cpp',
      wrapperSha256: 'a6eb81f1839ce85fe04e652bfad9bcf5fa5505eebb0ea7ccda47497b739f7e2e',
      wasmSha256: '94e0ec3e81b6d26f52e7e42cfc823e4fcf970ebe428f497aa66db6e64d4bd307',
      method: 'Custom two-particle nonbonded Lennard-Jones 12/6 single point',
      units: 'potential energy kJ/mol; forces kJ/(mol nm); coordinates angstrom',
      scope: 'Two neutral generic sites with explicitly supplied LJ parameters; no Sage/RDKit parameterization, minimization, or molecular accuracy claim.',
    },
  };
  return result;
}
