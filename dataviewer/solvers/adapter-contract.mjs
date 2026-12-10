const MAX_INPUT_CHARS = 64_000;
const MAX_METRICS = 200;
const MAX_METRIC_LABEL = 120;
const MAX_GEOMETRY_CHARS = 8_000_000;
const ALLOWED_FORMATS = new Set(['xyz', 'sdf', 'mol', 'pdb', 'cif']);
const MAX_NETWORK_NODES = 64;
const MAX_SPHERE_GEOMETRY_SITES = 24;
const SPHERE_GEOMETRY_SAMPLE_COUNTS = new Set([256, 1024, 4096]);
const ROTOR_EXACT_KEYS = Object.freeze(['maximumJ', 'rotationalConstantCmInverse', 'levels', 'adjacentLevelGaps',
  'linearityResidual', 'linearityTolerance', 'perpendicularMomentDaltonAngstrom2', 'normalizedPrincipalMoments', 'normalizedEigenResidual']);
const ROTOR_RELATIVE_TOLERANCE = 1e-12;
const ROTOR_LINEARITY_TOLERANCE = 1e-10;
const ROTOR_EIGEN_RESIDUAL_LIMIT = 1e-10;
const ROTOR_PLANCK_JOULE_SECOND = 6.62607015e-34;
const ROTOR_SPEED_OF_LIGHT_METRE_PER_SECOND = 299792458;
const ROTOR_ATOMIC_MASS_CONSTANT_KILOGRAM = 1.66053906892e-27;
const ROTOR_DALTON_ANGSTROM2_TO_KG_METRE2 = ROTOR_ATOMIC_MASS_CONSTANT_KILOGRAM * 1e-20;
const PAIR_MEASUREMENT_EXACT_KEYS = Object.freeze([
  'kind', 'firstIndex', 'secondIndex', 'firstLabel', 'secondLabel', 'distanceAngstrom', 'meaning',
]);
export const PAIR_MEASUREMENT_KIND = 'geometric-point-pair-distance';
export const PAIR_MEASUREMENT_MEANING = 'Geometric point-pair measurement; not a chemical bond.';
const PAIR_MEASUREMENT_RELATIVE_TOLERANCE = 1e-12;

function pairMeasurementExactDataRecord(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new TypeError('Pair measurement must be a plain data record.');
  }
  const keys = Reflect.ownKeys(value);
  if (keys.length !== PAIR_MEASUREMENT_EXACT_KEYS.length
    || keys.some(key => typeof key !== 'string' || !PAIR_MEASUREMENT_EXACT_KEYS.includes(key))) {
    throw new TypeError('Pair measurement contains unknown or missing fields.');
  }
  const copy = {};
  for (const key of PAIR_MEASUREMENT_EXACT_KEYS) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== true) {
      throw new TypeError('Pair measurement must contain enumerable data fields only.');
    }
    copy[key] = descriptor.value;
  }
  return copy;
}

function pairMeasurementRelativeEqual(actual, expected) {
  if (actual === 0 || expected === 0) return actual === expected;
  if (actual === expected) return true;
  const scale = Math.max(Math.abs(actual), Math.abs(expected));
  return scale > 0 && Math.abs(actual - expected) <= PAIR_MEASUREMENT_RELATIVE_TOLERANCE * scale;
}

function validatePairMeasurement(value, { metrics, network, structure, sphereGeometry, provenance }) {
  const measurement = pairMeasurementExactDataRecord(value);
  if (measurement.kind !== PAIR_MEASUREMENT_KIND || measurement.meaning !== PAIR_MEASUREMENT_MEANING) {
    throw new TypeError('Pair measurement kind or meaning is unsupported.');
  }
  if (!network || structure || sphereGeometry || network.edges.length !== 0) {
    throw new TypeError('Pair measurement requires a no-edge point network.');
  }
  const count = network.nodeCoordinatesAngstrom.length;
  if (count < 2 || count > 32) {
    throw new RangeError('Pair measurement requires a network with 2–32 points.');
  }
  if (!Number.isSafeInteger(measurement.firstIndex) || !Number.isSafeInteger(measurement.secondIndex)
    || measurement.firstIndex < 0 || measurement.secondIndex <= measurement.firstIndex || measurement.secondIndex >= count) {
    throw new RangeError('Pair measurement indices must identify an ascending in-range point pair.');
  }
  if (typeof measurement.firstLabel !== 'string' || typeof measurement.secondLabel !== 'string'
    || measurement.firstLabel !== network.nodeLabels[measurement.firstIndex]
    || measurement.secondLabel !== network.nodeLabels[measurement.secondIndex]) {
    throw new TypeError('Pair measurement labels must match their network point indices.');
  }
  const distance = measurement.distanceAngstrom;
  if (typeof distance !== 'number' || !Number.isFinite(distance) || distance < 0 || distance > 700) {
    throw new RangeError('Pair measurement distance must be finite and within 0–700 Å.');
  }
  const first = network.nodeCoordinatesAngstrom[measurement.firstIndex];
  const second = network.nodeCoordinatesAngstrom[measurement.secondIndex];
  const endpointDistance = Math.hypot(first[0] - second[0], first[1] - second[1], first[2] - second[2]);
  if (!Number.isFinite(endpointDistance) || !pairMeasurementRelativeEqual(distance, endpointDistance)) {
    throw new RangeError('Pair measurement distance must agree with its actual network endpoints.');
  }
  const maximumMetrics = metrics.filter(metric => metric.label === 'Maximum pair separation');
  if (maximumMetrics.length !== 1 || maximumMetrics[0].units !== 'Å'
    || !pairMeasurementRelativeEqual(maximumMetrics[0].value, distance)) {
    throw new RangeError('Pair measurement distance must agree with the maximum pair metric.');
  }
  if (provenance.maximumPairFirstIndex !== measurement.firstIndex
    || provenance.maximumPairSecondIndex !== measurement.secondIndex
    || provenance.maximumPairFirstLabel !== measurement.firstLabel
    || provenance.maximumPairSecondLabel !== measurement.secondLabel) {
    throw new TypeError('Pair measurement must agree with maximum-pair provenance.');
  }
  return measurement;
}

function rotorExactKeys(value, expected, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value)
    || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) {
    throw new TypeError(`${label} must be a plain record.`);
  }
  const keys = Reflect.ownKeys(value);
  if (keys.length !== expected.length || keys.some(key => typeof key !== 'string' || !expected.includes(key))) {
    throw new TypeError(`${label} contains unknown or missing fields.`);
  }
  for (const key of expected) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.hasOwn(descriptor, 'value')) throw new TypeError(`${label} must contain only data fields.`);
  }
}

function rotorRelativeEqual(actual, expected) {
  if (actual === expected) return true;
  const scale = Math.max(Math.abs(actual), Math.abs(expected));
  return scale > 0 && Math.abs(actual - expected) <= ROTOR_RELATIVE_TOLERANCE * scale;
}

function rotorDenseArray(value, length, label) {
  if (!Array.isArray(value) || value.length !== length) throw new TypeError(`${label} has the wrong array length.`);
  const keys = Reflect.ownKeys(value);
  if (keys.length !== length + 1 || !keys.includes('length')) throw new TypeError(`${label} must be a dense array without extra fields.`);
  for (let index = 0; index < length; index++) {
    const descriptor = Object.getOwnPropertyDescriptor(value, String(index));
    if (!descriptor || !Object.hasOwn(descriptor, 'value')) throw new TypeError(`${label} must contain dense data values.`);
  }
  return value;
}

function validateRotor(value, metrics, network, structure, sphereGeometry) {
  rotorExactKeys(value, ROTOR_EXACT_KEYS, 'Rotor output');
  if (!Number.isSafeInteger(value.maximumJ) || value.maximumJ < 1 || value.maximumJ > 20) {
    throw new RangeError('Rotor maximumJ must be an integer from 1 through 20.');
  }
  if (!Number.isFinite(value.rotationalConstantCmInverse) || value.rotationalConstantCmInverse <= 0
    || !Number.isFinite(value.perpendicularMomentDaltonAngstrom2) || value.perpendicularMomentDaltonAngstrom2 <= 0) {
    throw new RangeError('Rotor constant and perpendicular moment must be finite and positive.');
  }
  if (value.linearityTolerance !== ROTOR_LINEARITY_TOLERANCE
    || !Number.isFinite(value.linearityResidual) || value.linearityResidual < 0
    || value.linearityResidual > ROTOR_LINEARITY_TOLERANCE) {
    throw new RangeError('Rotor linearity residual must be within the frozen relative tolerance.');
  }
  if (!rotorDenseArray(value.normalizedPrincipalMoments, 3, 'Rotor normalized principal moments')
    || !value.normalizedPrincipalMoments.every(Number.isFinite)) {
    throw new TypeError('Rotor normalized principal moments must contain three finite values.');
  }
  const moments = [...value.normalizedPrincipalMoments];
  if (moments[0] > moments[1] || moments[1] > moments[2]
    || moments[0] < -ROTOR_LINEARITY_TOLERANCE || moments[2] > 1 + ROTOR_LINEARITY_TOLERANCE) {
    throw new RangeError('Rotor normalized principal moments must be sorted within the normalized PSD bounds.');
  }
  if (!Number.isFinite(value.normalizedEigenResidual) || value.normalizedEigenResidual < 0
    || value.normalizedEigenResidual > ROTOR_EIGEN_RESIDUAL_LIMIT) {
    throw new RangeError('Rotor normalized eigen residual is outside the shared solver residual bound.');
  }
  const perpendicularMean = (moments[1] + moments[2]) / 2;
  if (!(perpendicularMean > 0)) throw new RangeError('Rotor normalized perpendicular moments must be positive.');
  const expectedLinearityResidual = Math.max(Math.abs(moments[0]), Math.abs(moments[2] - moments[1])) / perpendicularMean;
  if (!rotorRelativeEqual(value.linearityResidual, expectedLinearityResidual)) {
    throw new RangeError('Rotor linearity residual does not agree with its normalized moments.');
  }
  const momentSI = value.perpendicularMomentDaltonAngstrom2 * ROTOR_DALTON_ANGSTROM2_TO_KG_METRE2;
  const expectedB = ROTOR_PLANCK_JOULE_SECOND
    / (8 * Math.PI ** 2 * (100 * ROTOR_SPEED_OF_LIGHT_METRE_PER_SECOND) * momentSI);
  if (!Number.isFinite(expectedB) || expectedB <= 0
    || !rotorRelativeEqual(value.rotationalConstantCmInverse, expectedB)) {
    throw new RangeError('Rotor constant B does not agree with its supplied perpendicular moment.');
  }
  rotorDenseArray(value.levels, value.maximumJ + 1, 'Rotor levels');
  const levels = value.levels.map((row, index) => {
    rotorExactKeys(row, ['J', 'energyCmInverse'], 'Rotor level');
    const expectedEnergy = value.rotationalConstantCmInverse * index * (index + 1);
    if (row.J !== index || !Number.isFinite(row.energyCmInverse) || row.energyCmInverse < 0
      || !rotorRelativeEqual(row.energyCmInverse, expectedEnergy)) {
      throw new RangeError('Rotor level rows must be ordered and agree with B*J*(J+1).');
    }
    return { J: row.J, energyCmInverse: row.energyCmInverse };
  });
  rotorDenseArray(value.adjacentLevelGaps, value.maximumJ, 'Rotor adjacent-gap table');
  const adjacentLevelGaps = value.adjacentLevelGaps.map((row, index) => {
    rotorExactKeys(row, ['lowerJ', 'upperJ', 'gapCmInverse'], 'Rotor adjacent gap');
    const expectedGap = 2 * value.rotationalConstantCmInverse * (index + 1);
    if (row.lowerJ !== index || row.upperJ !== index + 1 || !Number.isFinite(row.gapCmInverse)
      || row.gapCmInverse <= 0 || !rotorRelativeEqual(row.gapCmInverse, expectedGap)) {
      throw new RangeError('Rotor adjacent-gap rows must be ordered and agree with 2*B*(J+1).');
    }
    return { lowerJ: row.lowerJ, upperJ: row.upperJ, gapCmInverse: row.gapCmInverse };
  });

  const expectedMetrics = [
    ['Site count', 'sites'], ['Total supplied mass', 'Da'], ['Perpendicular moment mean', 'Da Å²'],
    ['Rigid-rotor constant B', 'cm⁻¹'], ['Relative linearity residual', 'dimensionless'],
  ];
  if (metrics.length !== expectedMetrics.length
    || expectedMetrics.some(([label, units], index) => metrics[index]?.label !== label || metrics[index]?.units !== units)) {
    throw new TypeError('Rotor result must retain its five ordered summary metrics and units.');
  }
  if (!Number.isSafeInteger(metrics[0].value) || metrics[0].value < 2 || metrics[0].value > 64
    || metrics[0].value !== network?.nodeCoordinatesAngstrom.length
    || !Number.isFinite(metrics[1].value) || metrics[1].value <= 0 || metrics[1].value > 640_000
    || !rotorRelativeEqual(metrics[2].value, value.perpendicularMomentDaltonAngstrom2)
    || !rotorRelativeEqual(metrics[3].value, value.rotationalConstantCmInverse)
    || !rotorRelativeEqual(metrics[4].value, value.linearityResidual)) {
    throw new RangeError('Rotor summary metrics do not agree with the canonical table and geometry.');
  }
  if (!network || structure || sphereGeometry || network.edges.length !== 0
    || network.nodeCoordinatesAngstrom.some(point => point.some(component => Math.abs(component) > 400))
    || !network.nodeValues || network.nodeValues.length !== metrics[0].value
    || network.nodeValues.some(item => item <= 0 || item > 1)) {
    throw new TypeError('Rotor output requires a bounded COM-centered, no-edge supplied point cloud.');
  }
  return {
    maximumJ: value.maximumJ,
    rotationalConstantCmInverse: value.rotationalConstantCmInverse,
    levels,
    adjacentLevelGaps,
    linearityResidual: value.linearityResidual,
    linearityTolerance: value.linearityTolerance,
    perpendicularMomentDaltonAngstrom2: value.perpendicularMomentDaltonAngstrom2,
    normalizedPrincipalMoments: moments,
    normalizedEigenResidual: value.normalizedEigenResidual,
  };
}

function validateNetwork(value) {
  if (value == null) return null;
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Network output must be an object.');
  const nodeCoordinates = value.nodeCoordinatesAngstrom;
  if (!Array.isArray(nodeCoordinates) || nodeCoordinates.length < 2 || nodeCoordinates.length > MAX_NETWORK_NODES
    || !nodeCoordinates.every(point => Array.isArray(point) && point.length === 3
      && point.every(number => Number.isFinite(number) && Math.abs(number) <= 1000))) {
    throw new TypeError(`Network output must contain 2–${MAX_NETWORK_NODES} finite coordinate triples within ±1000 Å.`);
  }
  const edges = value.edges;
  const edgeLimit = nodeCoordinates.length * (nodeCoordinates.length - 1) / 2;
  if (!Array.isArray(edges) || edges.length > edgeLimit || !edges.every(edge => Array.isArray(edge) && edge.length === 2
    && Number.isSafeInteger(edge[0]) && Number.isSafeInteger(edge[1]) && edge[0] >= 0 && edge[1] > edge[0]
    && edge[1] < nodeCoordinates.length)) throw new TypeError('Network edges must be unique-capable ascending node-index pairs within the node list.');
  const pairs = new Set(edges.map(edge => `${edge[0]}:${edge[1]}`));
  if (pairs.size !== edges.length) throw new TypeError('Network output contains duplicate edges.');
  const nodeLabels = value.nodeLabels ?? nodeCoordinates.map((_, index) => String(index + 1));
  if (!Array.isArray(nodeLabels) || nodeLabels.length !== nodeCoordinates.length
    || !nodeLabels.every(label => typeof label === 'string' && /^[A-Za-z0-9._-]{1,20}$/u.test(label))) {
    throw new TypeError('Network node labels must be short text, one label per node.');
  }
  let nodeValues = null;
  if (value.nodeValues != null) {
    if (!Array.isArray(value.nodeValues) || value.nodeValues.length !== nodeCoordinates.length
      || !value.nodeValues.every(Number.isFinite)) throw new TypeError('Network node values must be finite and match node count.');
    nodeValues = [...value.nodeValues];
  }
  const network = {
    label: cleanText(value.label, 'Network label', 120),
    nodeCoordinatesAngstrom: nodeCoordinates.map(point => [...point]),
    nodeLabels: [...nodeLabels], edges: edges.map(edge => [...edge]), nodeValues,
    nodeValueMeaning: value.nodeValueMeaning == null || value.nodeValueMeaning === '' ? '' : cleanText(value.nodeValueMeaning, 'Network node-value meaning', 240),
    edgeMeaning: value.edgeMeaning == null ? 'Undirected graph edge; not a chemical bond.' : cleanText(value.edgeMeaning, 'Network edge meaning', 240),
  };
  if (value.coordinatesMeaning != null) {
    network.coordinatesMeaning = cleanText(value.coordinatesMeaning, 'Network coordinate meaning', 240);
  }
  return network;
}

function validateSphereGeometry(value) {
  if (value == null) return null;
  if (typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Sphere geometry output must be an object.');
  const allowedKeys = ['kind', 'centersAngstrom', 'siteLabels', 'expandedRadiiAngstrom', 'samplesPerSphere', 'exposedSampleCounts', 'estimatedAreasAngstrom2'];
  const keys = Reflect.ownKeys(value);
  if (keys.length !== allowedKeys.length || keys.some(key => typeof key !== 'string' || !allowedKeys.includes(key))) {
    throw new TypeError('Sphere geometry output contains unknown or missing fields.');
  }
  if (value.kind !== 'sampled-expanded-spheres') throw new TypeError('Sphere geometry kind is not supported.');
  const centers = value.centersAngstrom, labels = value.siteLabels, radii = value.expandedRadiiAngstrom;
  const counts = value.exposedSampleCounts, areas = value.estimatedAreasAngstrom2;
  if (!Array.isArray(centers) || centers.length < 1 || centers.length > MAX_SPHERE_GEOMETRY_SITES
    || !Array.isArray(labels) || labels.length !== centers.length
    || !Array.isArray(radii) || radii.length !== centers.length
    || !Array.isArray(counts) || counts.length !== centers.length
    || !Array.isArray(areas) || areas.length !== centers.length) {
    throw new TypeError(`Sphere geometry must contain matching per-site arrays for 1–${MAX_SPHERE_GEOMETRY_SITES} sites.`);
  }
  const samples = value.samplesPerSphere;
  if (!SPHERE_GEOMETRY_SAMPLE_COUNTS.has(samples)) throw new RangeError('Sphere geometry samplesPerSphere is unsupported.');
  const uniqueLabels = new Set();
  const copiedCenters = new Array(centers.length), copiedLabels = new Array(centers.length);
  const copiedRadii = new Array(centers.length), copiedCounts = new Array(centers.length), copiedAreas = new Array(centers.length);
  for (let site = 0; site < centers.length; site++) {
    const point = centers[site], label = labels[site], radius = radii[site], exposedCount = counts[site], area = areas[site];
    if (!Array.isArray(point) || point.length !== 3 || [0, 1, 2].some(axis => !Object.hasOwn(point, axis)
      || !Number.isFinite(point[axis]) || Math.abs(point[axis]) > 1000)) {
      throw new RangeError('Sphere geometry centers must be finite coordinate triples within ±1000 Å.');
    }
    if (typeof label !== 'string' || !/^[A-Za-z0-9._-]{1,20}$/u.test(label) || uniqueLabels.has(label)) {
      throw new TypeError('Sphere geometry labels must be unique short ASCII identifiers.');
    }
    if (!Number.isFinite(radius) || radius < 0.05 || radius > 55) throw new RangeError('Expanded sphere radii must be finite and within 0.05–55 Å.');
    if (!Number.isSafeInteger(exposedCount) || exposedCount < 0 || exposedCount > samples) throw new RangeError('Sphere geometry exposed sample counts are invalid.');
    if (!Number.isFinite(area) || area < 0) throw new RangeError('Sphere geometry areas must be finite and nonnegative.');
    const expectedArea = 4 * Math.PI * radius * radius * (exposedCount / samples);
    const areaTolerance = 64 * Number.EPSILON * Math.max(1, Math.abs(expectedArea));
    if (Math.abs(area - expectedArea) > areaTolerance) throw new RangeError('Sphere geometry areas do not agree with their exposed sample counts.');
    uniqueLabels.add(label);
    copiedCenters[site] = [point[0], point[1], point[2]];
    copiedLabels[site] = label;
    copiedRadii[site] = radius;
    copiedCounts[site] = exposedCount;
    copiedAreas[site] = area;
  }
  return { kind: 'sampled-expanded-spheres', centersAngstrom: copiedCenters, siteLabels: copiedLabels,
    expandedRadiiAngstrom: copiedRadii, samplesPerSphere: samples,
    exposedSampleCounts: copiedCounts, estimatedAreasAngstrom2: copiedAreas };
}

function validateProvenance(value) {
  if (value == null) return {};
  if (typeof value !== 'object' || Array.isArray(value)) throw new TypeError('Result provenance must be a JSON object.');
  const entries = Object.entries(value);
  if (entries.length > 32) throw new TypeError('Result provenance may contain at most 32 fields.');
  const provenance = {};
  for (const [key, item] of entries) {
    if (!/^[A-Za-z][A-Za-z0-9_-]{0,63}$/u.test(key)) throw new TypeError('Result provenance contains an invalid field name.');
    if (typeof item === 'string' && item.length <= 1000) provenance[key] = item;
    else if (typeof item === 'number' && Number.isFinite(item)) provenance[key] = item;
    else if (typeof item === 'boolean' || item === null) provenance[key] = item;
    else throw new TypeError(`Result provenance field "${key}" has an unsupported value.`);
  }
  return provenance;
}

export function parseJsonInput(raw) {
  if (typeof raw !== 'string' || raw.length > MAX_INPUT_CHARS) {
    throw new TypeError(`JSON input must be text no longer than ${MAX_INPUT_CHARS} characters.`);
  }
  let value;
  try { value = JSON.parse(raw); }
  catch { throw new SyntaxError('Input is not valid JSON. Check quotes, commas, and brackets.'); }
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new TypeError('Solver input must be a JSON object.');
  }
  return value;
}

function cleanText(value, label, max = MAX_METRIC_LABEL) {
  if (typeof value !== 'string' || !value.trim() || value.length > max) {
    throw new TypeError(`${label} must be non-empty text no longer than ${max} characters.`);
  }
  return value.trim();
}

export function validateSolverResult(result) {
  if (!result || typeof result !== 'object' || Array.isArray(result)) throw new TypeError('Adapter returned no result object.');
  const pairMeasurementDescriptor = Object.getOwnPropertyDescriptor(result, 'pairMeasurement');
  if (pairMeasurementDescriptor && (!Object.hasOwn(pairMeasurementDescriptor, 'value') || !pairMeasurementDescriptor.enumerable)) {
    throw new TypeError('Pair measurement must be an enumerable data property.');
  }
  if (!Array.isArray(result.metrics) || result.metrics.length > MAX_METRICS) {
    throw new TypeError(`Adapter result must contain an array of at most ${MAX_METRICS} numeric metrics.`);
  }
  const metrics = result.metrics.map((metric, index) => {
    if (!metric || typeof metric !== 'object' || !Number.isFinite(metric.value)) {
      throw new TypeError(`Metric ${index + 1} must include a finite numeric value.`);
    }
    return {
      label: cleanText(metric.label, `Metric ${index + 1} label`),
      value: metric.value,
      units: typeof metric.units === 'string' ? metric.units.slice(0, 80) : '',
    };
  });
  let structure = null;
  if (result.structure != null) {
    if (typeof result.structure !== 'object' || Array.isArray(result.structure)) throw new TypeError('Structure output must be an object.');
    const format = cleanText(result.structure.format, 'Structure format', 12).toLowerCase();
    const data = result.structure.data;
    if (!ALLOWED_FORMATS.has(format)) throw new TypeError(`Structure format "${format}" is not supported by this viewer.`);
    if (typeof data !== 'string' || !data.trim() || data.length > MAX_GEOMETRY_CHARS) {
      throw new TypeError('Structure text must be non-empty and fit the 8 MB display limit.');
    }
    structure = { format, data, label: typeof result.structure.label === 'string' ? result.structure.label.slice(0, 180) : '', units: typeof result.structure.units === 'string' ? result.structure.units.slice(0, 40) : '' };
  }
  const network = validateNetwork(result.network);
  if (structure && network) throw new TypeError('An adapter must return either molecular structure or network geometry, not both.');
  const sphereGeometry = validateSphereGeometry(result.sphereGeometry);
  if (sphereGeometry && (structure || network)) throw new TypeError('An adapter must return only one geometry type.');
  const summary = result.summary == null ? '' : cleanText(result.summary, 'Result summary', 1200);
  const provenance = validateProvenance(result.provenance);
  const normalized = { schema: 1, summary, metrics, structure, network, provenance };
  if (sphereGeometry) normalized.sphereGeometry = sphereGeometry;
  if (result.rotor != null) normalized.rotor = validateRotor(result.rotor, metrics, network, structure, sphereGeometry);
  if (pairMeasurementDescriptor) {
    normalized.pairMeasurement = validatePairMeasurement(pairMeasurementDescriptor.value,
      { metrics, network, structure, sphereGeometry, provenance });
  }
  return normalized;
}

export function validateAdapter(adapter) {
  if (!adapter || typeof adapter !== 'object') throw new TypeError('Solver adapter is missing.');
  if (typeof adapter.id !== 'string' || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(adapter.id)) throw new TypeError('Adapter ID is invalid.');
  if (typeof adapter.run !== 'function') throw new TypeError('Adapter has no run(input, context) function.');
  if (!Array.isArray(adapter.evidence) || adapter.evidence.length === 0) throw new TypeError('Adapter requires reviewed source evidence.');
  return adapter;
}
