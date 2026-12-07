const REQUIRED_KEYS = Object.freeze(['name', 'coordinatesAngstrom', 'cutoffAngstrom', 'modeCount', 'springScale', 'relativeMasses']);
const MAX_INPUT_CHARS = 24_000;

function ordinaryRecord(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    && Object.getPrototypeOf(value) === Object.prototype;
}

function ownDataRecord(value, expected, label) {
  if (!ordinaryRecord(value)) throw new TypeError(`${label} must be an ordinary JSON object.`);
  const keys = Reflect.ownKeys(value);
  if (keys.length !== expected.length || keys.some(key => typeof key !== 'string' || !expected.includes(key))) {
    throw new TypeError(`${label} must contain exactly: ${expected.join(', ')}.`);
  }
  const result = Object.create(null);
  for (const key of expected) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.hasOwn(descriptor, 'value') || !descriptor.enumerable) {
      throw new TypeError(`${label} fields must be own enumerable data properties.`);
    }
    result[key] = descriptor.value;
  }
  return result;
}

function denseOrdinaryArray(value, minimum, maximum, label) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) {
    throw new TypeError(`${label} must be an ordinary array.`);
  }
  const descriptor = Object.getOwnPropertyDescriptor(value, 'length');
  const length = descriptor && Object.hasOwn(descriptor, 'value') ? descriptor.value : NaN;
  if (!Number.isSafeInteger(length) || length < minimum || length > maximum) {
    throw new RangeError(`${label} count must be between ${minimum} and ${maximum}.`);
  }
  const keys = Reflect.ownKeys(value);
  if (keys.length !== length + 1 || !keys.includes('length')) {
    throw new TypeError(`${label} must be dense and have no extra properties.`);
  }
  const copy = new Array(length);
  for (let index = 0; index < length; index += 1) {
    const item = Object.getOwnPropertyDescriptor(value, String(index));
    if (!item || !Object.hasOwn(item, 'value') || !item.enumerable) {
      throw new TypeError(`${label} entries must be own enumerable data properties.`);
    }
    copy[index] = item.value;
  }
  return copy;
}

function inertArray(values) {
  const copy = values.map(value => value);
  Object.defineProperty(copy, 'toJSON', { value: undefined, enumerable: false });
  return copy;
}

export function validateFirstPartyMassWeightedANMInput(value) {
  const raw = ownDataRecord(value, REQUIRED_KEYS, 'Mass-weighted ANM input');
  if (typeof raw.name !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9 ._-]{0,47}$/u.test(raw.name)) {
    throw new TypeError('Name must contain 1-48 ASCII letters, digits, spaces, periods, underscores or hyphens.');
  }
  const rows = denseOrdinaryArray(raw.coordinatesAngstrom, 4, 8, 'Coordinate');
  const coordinatesAngstrom = rows.map(row => denseOrdinaryArray(row, 3, 3, 'Coordinate triple').map(component => {
    if (typeof component !== 'number' || !Number.isFinite(component) || Math.abs(component) > 20) {
      throw new RangeError('Coordinates must be finite numbers within +/-20 Angstrom.');
    }
    return Object.is(component, -0) ? 0 : component;
  }));
  for (let i = 0; i < coordinatesAngstrom.length; i += 1) {
    for (let j = 0; j < i; j += 1) {
      const a = coordinatesAngstrom[i], b = coordinatesAngstrom[j];
      if (Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]) < 0.001) {
        throw new RangeError('Supplied sites must not coincide within 0.001 Angstrom.');
      }
    }
  }
  const relativeMasses = denseOrdinaryArray(raw.relativeMasses, rows.length, rows.length, 'Relative mass').map(mass => {
    if (typeof mass !== 'number' || !Number.isFinite(mass) || mass < 1 || mass > 16) {
      throw new RangeError('Relative masses must be finite numbers within [1,16], one per supplied site.');
    }
    return mass;
  });
  if (typeof raw.cutoffAngstrom !== 'number' || !Number.isFinite(raw.cutoffAngstrom)
    || raw.cutoffAngstrom <= 0 || raw.cutoffAngstrom > 100) {
    throw new RangeError('Cutoff must be a finite number within (0,100] Angstrom.');
  }
  if (!Number.isSafeInteger(raw.modeCount) || raw.modeCount < 1 || raw.modeCount > 3 * rows.length - 6) {
    throw new RangeError('Mode count must be an integer from 1 through 3N minus 6.');
  }
  if (typeof raw.springScale !== 'number' || !Number.isFinite(raw.springScale)
    || raw.springScale < 1e-4 || raw.springScale > 100) {
    throw new RangeError('springScale must be a finite number within [1e-4,100].');
  }
  const serializable = Object.create(null);
  serializable.name = raw.name;
  serializable.coordinatesAngstrom = inertArray(coordinatesAngstrom.map(point => inertArray(point)));
  serializable.cutoffAngstrom = raw.cutoffAngstrom;
  serializable.modeCount = raw.modeCount;
  serializable.springScale = raw.springScale;
  serializable.relativeMasses = inertArray(relativeMasses);
  if (JSON.stringify(serializable).length > MAX_INPUT_CHARS) {
    throw new RangeError(`Mass-weighted ANM input must be at most ${MAX_INPUT_CHARS} serialized JSON characters.`);
  }
  coordinatesAngstrom.forEach(Object.freeze);
  Object.freeze(coordinatesAngstrom);
  Object.freeze(relativeMasses);
  return Object.freeze({ name: raw.name, coordinatesAngstrom, cutoffAngstrom: raw.cutoffAngstrom,
    modeCount: raw.modeCount, springScale: raw.springScale, relativeMasses });
}

// Method verification (2026-12-07): the longitudinal central-force ANM
// construction was checked against Lin and Song (2010), ANM section, Eqs.4-5:
// https://link.springer.com/article/10.1186/1472-6807-10-S1-S3
// Each rest-contact contributes u*u^T with opposite off-diagonal blocks. This
// original bounded model uses supplied generic rest geometry, not an atomistic
// parameterization or calibrated protein prediction.
// Shared geometry/model description supports the worker calculation and reply
// checks. It constructs no eigenvalues and never substitutes reference outputs.
export function buildFirstPartyMassWeightedANMModel(untrustedInput) {
  const input = validateFirstPartyMassWeightedANMInput(untrustedInput);
  const siteCount = input.coordinatesAngstrom.length, dimension = 3 * siteCount;
  const matrix = Array(dimension * dimension).fill(0), edges = [];
  const inverseRoots = input.relativeMasses.map(mass => 1 / Math.sqrt(mass));
  const adjacency = Array.from({ length: siteCount }, () => []);
  for (let i = 0; i < siteCount; i += 1) {
    for (let j = i + 1; j < siteCount; j += 1) {
      const a = input.coordinatesAngstrom[i], b = input.coordinatesAngstrom[j];
      const delta = [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
      const distance = Math.hypot(...delta);
      if (distance >= input.cutoffAngstrom) continue;
      edges.push([i, j]); adjacency[i].push(j); adjacency[j].push(i);
      const unit = delta.map(component => component / distance);
      for (let row = 0; row < 3; row += 1) {
        for (let col = 0; col < 3; col += 1) {
          const block = unit[row] * unit[col];
          const ir = 3 * i + row, ic = 3 * i + col, jr = 3 * j + row, jc = 3 * j + col;
          matrix[ir * dimension + ic] += block * inverseRoots[i] * inverseRoots[i];
          matrix[jr * dimension + jc] += block * inverseRoots[j] * inverseRoots[j];
          matrix[ir * dimension + jc] -= block * inverseRoots[i] * inverseRoots[j];
          matrix[jr * dimension + ic] -= block * inverseRoots[j] * inverseRoots[i];
        }
      }
    }
  }
  const visited = new Set([0]), queue = [0];
  while (queue.length) {
    const site = queue.shift();
    for (const next of adjacency[site]) if (!visited.has(next)) { visited.add(next); queue.push(next); }
  }
  if (visited.size !== siteCount) throw new RangeError('Mass-weighted ANM contact graph must be connected.');
  let infinityNorm = 0;
  for (let row = 0; row < dimension; row += 1) {
    let sum = 0;
    for (let col = 0; col < dimension; col += 1) sum += Math.abs(matrix[row * dimension + col]);
    infinityNorm = Math.max(infinityNorm, sum);
  }
  if (!matrix.every(Number.isFinite) || !Number.isFinite(infinityNorm)) throw new Error('Mass-weighted ANM operator is non-finite.');
  return { input, siteCount, dimension, matrix, edges, infinityNorm };
}

export const massWeightedANMOutputContract = Object.freeze({
  eigenvaluePrefix: 'Mass-weighted ANM positive eigenvalue ',
  eigenvalueUnits: 'arbitrary spring-scale per relative-mass units',
  angularFrequencyPrefix: 'Relative model angular-frequency factor ',
  angularFrequencyUnits: 'square root of arbitrary spring-scale per relative-mass units',
  residualLabel: 'Maximum mass-weighted eigenpair residual',
  residualUnits: 'spring-scaled mass-weighted Hessian (2-norm)',
  engine: 'Original first-party mass-weighted ANM with first-party double-precision Jacobi eigensolver',
  method: 'Mass-weighted central-force contact-network Hessian',
  massMeaning: 'Caller-supplied positive relative model masses; no inferred atomic masses or chemical identities.',
  angularFrequencyDefinition: 'sqrt(springScale * positive eigenvalue of M^(-1/2) H0 M^(-1/2)); an uncalibrated model angular-frequency factor, not Hz or a cyclic frequency.',
  coordinatesMeaning: 'Supplied Angstrom coordinates define contacts, rest directions and display positions; geometry is not optimized.',
  edgeMeaning: 'Distance-defined central-force model contact; not a chemical bond.',
  nodeValueMeaning: 'No covariance, fluctuation score or displacement eigenvector is reported in the mass-weighted mode.',
});

export const firstPartyMassWeightedANMInputLimits = Object.freeze({
  exactKeys: REQUIRED_KEYS, minSites: 4, maxSites: 8, coordinateAbsoluteMaxAngstrom: 20,
  minimumPairSeparationAngstrom: 0.001, massMin: 1, massMax: 16,
  springScaleMin: 1e-4, springScaleMax: 100, maxSerializedJSONCharacters: MAX_INPUT_CHARS,
  ordinaryOwnDataOnly: true, proxyTrapResistance: false,
});
