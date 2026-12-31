import { validateMolstarTraceViews } from './adapters/molstar-view-contract.mjs';

const MAX_INPUT_CHARS = 64_000;
const MAX_METRICS = 200;
const MAX_METRIC_LABEL = 120;
const MAX_GEOMETRY_CHARS = 8_000_000;
const MAX_CONFORMER_VIEWS = 4;
const MAX_CONFORMER_VIEW_JSON_BYTES = 1_000_000;
const ALLOWED_FORMATS = new Set(['xyz', 'sdf', 'mol', 'pdb', 'cif']);
const XYZ_ELEMENT_SYMBOLS = new Set(["H","He","Li","Be","B","C","N","O","F","Ne","Na","Mg","Al","Si","P","S","Cl","Ar","K","Ca","Sc","Ti","V","Cr","Mn","Fe","Co","Ni","Cu","Zn","Ga","Ge","As","Se","Br","Kr","Rb","Sr","Y","Zr","Nb","Mo","Tc","Ru","Rh","Pd","Ag","Cd","In","Sn","Sb","Te","I","Xe","Cs","Ba","La","Ce","Pr","Nd","Pm","Sm","Eu","Gd","Tb","Dy","Ho","Er","Tm","Yb","Lu","Hf","Ta","W","Re","Os","Ir","Pt","Au","Hg","Tl","Pb","Bi","Po","At","Rn","Fr","Ra","Ac","Th","Pa","U","Np","Pu","Am","Cm","Bk","Cf","Es","Fm","Md","No","Lr","Rf","Db","Sg","Bh","Hs","Mt","Ds","Rg","Cn","Nh","Fl","Mc","Lv","Ts","Og"]);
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

function validateForceVectors(value, network, structure, sphereGeometry) {
  if (value === undefined) return null;
  if (structure || sphereGeometry || !network || network.nodeCoordinatesAngstrom.length < 2
    || network.nodeCoordinatesAngstrom.length > 3) {
    throw new TypeError('Computed force vectors require a two- or three-site network result.');
  }
  const exactRecord = (record, keys, label) => {
    if (!record || typeof record !== 'object' || Array.isArray(record)
      || (Object.getPrototypeOf(record) !== Object.prototype && Object.getPrototypeOf(record) !== null)) {
      throw new TypeError(`${label} must be a plain data record.`);
    }
    const ownKeys = Reflect.ownKeys(record);
    if (ownKeys.length !== keys.length || ownKeys.some(key => typeof key !== 'string' || !keys.includes(key))) {
      throw new TypeError(`${label} contains unknown or missing fields.`);
    }
    const copy = {};
    for (const key of keys) {
      const descriptor = Object.getOwnPropertyDescriptor(record, key);
      if (!descriptor || !Object.hasOwn(descriptor, 'value') || descriptor.enumerable !== true) {
        throw new TypeError(`${label} must contain enumerable data fields only.`);
      }
      copy[key] = descriptor.value;
    }
    return copy;
  };
  const vectors = exactRecord(value, ['units', 'sites'], 'Computed force vectors');
  if (vectors.units !== 'kJ/(mol nm)' || !Array.isArray(vectors.sites)
    || Object.getPrototypeOf(vectors.sites) !== Array.prototype
    || vectors.sites.length !== network.nodeCoordinatesAngstrom.length || vectors.sites.length > 3
    || Reflect.ownKeys(vectors.sites).length !== vectors.sites.length + 1) {
    throw new TypeError('Computed force vectors require exact OpenMM units and one vector per network site.');
  }
  const sites = Array.from({ length: vectors.sites.length }, (_, index) => {
    if (!Object.hasOwn(vectors.sites, index)) throw new TypeError('Computed force vectors must be a dense site list.');
    const site = vectors.sites[index];
    const item = exactRecord(site, ['siteIndex', 'siteLabel', 'vector'], `Computed force vector ${index + 1}`);
    if (item.siteIndex !== index || item.siteLabel !== network.nodeLabels[index]
      || !Array.isArray(item.vector) || Object.getPrototypeOf(item.vector) !== Array.prototype
      || item.vector.length !== 3 || Reflect.ownKeys(item.vector).length !== 4
      || ![0, 1, 2].every(axis => Object.hasOwn(item.vector, axis)
        && typeof item.vector[axis] === 'number' && Number.isFinite(item.vector[axis])
        && Math.abs(item.vector[axis]) <= 1e9)) {
      throw new TypeError(`Computed force vector ${index + 1} must be finite, bounded XYZ data aligned with its network site.`);
    }
    return { siteIndex: index, siteLabel: item.siteLabel, vector: [...item.vector] };
  });
  return { units: vectors.units, sites };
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

function validateProvenance(value, { allowCafesGpuPairedQualification = false } = {}) {
  if (value == null) return {};
  if (typeof value !== 'object' || Array.isArray(value) || (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null))
    throw new TypeError('Result provenance must be a plain JSON object.');
  if (!allowCafesGpuPairedQualification) {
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
  if (allowCafesGpuPairedQualification && (value.cafesGpuPairedQualification !== 1
    || value.engine !== 'CAFES-QM9 retained stored-QH9 field comparison'))
    throw new TypeError('Nested provenance is limited to the exact CAFES paired qualification receipt.');
  const seen = new Set();
  let itemCount = 0;
  // Only samples[i].grid.axesAngstrom[row][column] needs a sixth level.
  const copy = (item, depth, field = 'receipt') => {
    itemCount++;
    if (itemCount > 512) throw new RangeError('Result provenance exceeds its nested data limit.');
    if (field === 'coordinate') {
      if (!Number.isFinite(item)) throw new TypeError('Grid coordinates must be finite numbers.');
      return item;
    }
    if (depth > 5) throw new RangeError('Result provenance exceeds its nested data limit.');
    if ((field === 'axes' || field === 'axis') && (!Array.isArray(item) || Object.getOwnPropertyDescriptor(item, 'length')?.value !== 3))
      throw new TypeError('Grid axes must be a 3 by 3 matrix.');
    if (item === null || typeof item === 'boolean') return item;
    if (typeof item === 'number' && Number.isFinite(item)) return item;
    if (typeof item === 'string' && item.length <= 4000) return item;
    if (!item || typeof item !== 'object' || seen.has(item)) throw new TypeError('Result provenance contains unsupported or cyclic data.');
    const array = Array.isArray(item), prototype = Object.getPrototypeOf(item);
    if (array ? prototype !== Array.prototype : prototype !== Object.prototype && prototype !== null)
      throw new TypeError('Result provenance contains a non-plain object.');
    const keys = Reflect.ownKeys(item);
    if (array) {
      const length = Object.getOwnPropertyDescriptor(item, 'length')?.value;
      if (!Number.isSafeInteger(length) || length > 64 || keys.length !== length + 1)
        throw new TypeError('Result provenance array is sparse or exceeds its item limit.');
      seen.add(item);
      const result = new Array(length);
      const child = field === 'samples' ? 'sample' : field === 'axes' ? 'axis' : field === 'axis' ? 'coordinate' : null;
      for (let index = 0; index < length; index++) {
        const descriptor = Object.getOwnPropertyDescriptor(item, String(index));
        if (!descriptor || !Object.hasOwn(descriptor, 'value') || !descriptor.enumerable)
          throw new TypeError('Result provenance arrays must contain data properties only.');
        result[index] = copy(descriptor.value, depth + 1, child);
      }
      seen.delete(item);
      return result;
    }
    if (keys.length > 32) throw new TypeError('Result provenance object exceeds its field limit.');
    seen.add(item);
    const result = {};
    for (const key of keys) {
      if (typeof key !== 'string' || !/^[A-Za-z][A-Za-z0-9_-]{0,63}$/u.test(key))
        throw new TypeError('Result provenance contains an invalid field name.');
      const descriptor = Object.getOwnPropertyDescriptor(item, key);
      if (!descriptor || !Object.hasOwn(descriptor, 'value') || !descriptor.enumerable)
        throw new TypeError('Result provenance objects must contain data properties only.');
      let child = null;
      if (field === 'receipt' && key === 'samples') child = 'samples';
      if (field === 'sample' && key === 'grid') child = 'grid';
      if (field === 'grid' && key === 'axesAngstrom') child = 'axes';
      result[key] = copy(descriptor.value, depth + 1, child);
    }
    seen.delete(item);
    return result;
  };
  const provenance = copy(value, 0);
  if (Object.keys(provenance).length > 32 || new TextEncoder().encode(JSON.stringify(provenance)).byteLength > 64 * 1024)
    throw new RangeError('Result provenance exceeds its output byte limit.');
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

function validateStructure(value, label = 'Structure') {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError(`${label} output must be an object.`);
  const format = cleanText(value.format, `${label} format`, 12).toLowerCase();
  const data = value.data;
  if (!ALLOWED_FORMATS.has(format)) throw new TypeError(`${label} format "${format}" is not supported by this viewer.`);
  if (typeof data !== 'string' || !data.trim() || data.length > MAX_GEOMETRY_CHARS) {
    throw new TypeError(`${label} text must be non-empty and fit the 8 MB display limit.`);
  }
  return { format, data, label: typeof value.label === 'string' ? value.label.slice(0, 180) : '',
    units: typeof value.units === 'string' ? value.units.slice(0, 40) : '' };
}

function validateConformerXyz(structure, explicitAtomCount, key) {
  if (structure.units !== 'angstrom') throw new TypeError(`Conformer view ${key} XYZ units must be angstrom.`);
  const lines = structure.data.replace(/\r\n/gu, '\n').split('\n');
  if (lines.at(-1) === '') lines.pop();
  if (!/^[1-9][0-9]{0,2}$/u.test(lines[0] || '')) throw new TypeError(`Conformer view ${key} XYZ atom count is invalid.`);
  const declaredCount = Number(lines[0]);
  if (declaredCount !== explicitAtomCount || declaredCount > 300 || lines.length !== declaredCount + 2) {
    throw new TypeError(`Conformer view ${key} XYZ rows must match its explicit atom count.`);
  }
  const coordinateToken = /^[+-]?(?:[0-9]+(?:\.[0-9]*)?|\.[0-9]+)(?:[eE][+-]?[0-9]+)?$/u;
  for (let index = 2; index < lines.length; index++) {
    const fields = lines[index].trim().split(/\s+/u);
    if (fields.length !== 4 || !XYZ_ELEMENT_SYMBOLS.has(fields[0])
      || fields.slice(1).some(token => !coordinateToken.test(token) || !Number.isFinite(Number(token)))) {
      throw new TypeError(`Conformer view ${key} XYZ atom row ${index - 1} is malformed or non-finite.`);
    }
  }
}

function validateConformerViews(value, selectedKey, structure, metrics, provenance) {
  if (value === undefined && selectedKey === undefined) return null;
  if (!Array.isArray(value) || value.length < 1 || value.length > MAX_CONFORMER_VIEWS) {
    throw new TypeError(`Conformer views must contain one to ${MAX_CONFORMER_VIEWS} successful candidates.`);
  }
  const keys = new Set(), seeds = new Set();
  const views = value.map((candidate, index) => {
    const expectedKeys = ['key', 'seed', 'initialEnergy', 'minimizedEnergy', 'energyChange', 'minimizerReturnCode', 'explicitAtomCount', 'structure'];
    if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)
      || Reflect.ownKeys(candidate).length !== expectedKeys.length
      || Reflect.ownKeys(candidate).some(key => typeof key !== 'string' || !expectedKeys.includes(key))) {
      throw new TypeError(`Conformer view ${index + 1} must contain exactly the supported fields.`);
    }
    const { key, seed, initialEnergy, minimizedEnergy, energyChange, minimizerReturnCode, explicitAtomCount } = candidate;
    if (!Number.isSafeInteger(seed) || seed < 1 || seed > 4 || key !== `seed-${seed}` || keys.has(key) || seeds.has(seed)) {
      throw new TypeError(`Conformer view ${index + 1} has a duplicate or invalid seed key.`);
    }
    if (![initialEnergy, minimizedEnergy, energyChange].every(Number.isFinite)
      || energyChange !== minimizedEnergy - initialEnergy || minimizerReturnCode !== 0
      || !Number.isSafeInteger(explicitAtomCount) || explicitAtomCount < 1 || explicitAtomCount > 300) {
      throw new TypeError(`Conformer view ${key} does not describe a finite converged candidate.`);
    }
    const copiedStructure = validateStructure(candidate.structure, `Conformer view ${key} structure`);
    if (copiedStructure.format !== 'xyz') throw new TypeError(`Conformer view ${key} must use XYZ geometry.`);
    validateConformerXyz(copiedStructure, explicitAtomCount, key);
    keys.add(key); seeds.add(seed);
    return { key, seed, initialEnergy, minimizedEnergy, energyChange, minimizerReturnCode, explicitAtomCount, structure: copiedStructure };
  });
  if (!keys.has(selectedKey)) throw new TypeError('Selected conformer key must identify a returned successful view.');
  const selected = views.find(view => view.key === selectedKey);
  if (!structure || structure.format !== selected.structure.format || structure.data !== selected.structure.data
    || structure.units !== selected.structure.units || provenance.selectedSeed !== selected.seed) {
    throw new TypeError('Default structure and provenance must identify the selected conformer view.');
  }
  const values = new Map(metrics.map(metric => [metric.label, metric.value]));
  if (!Number.isSafeInteger(provenance.conformerCount) || provenance.conformerCount < 2 || provenance.conformerCount > MAX_CONFORMER_VIEWS
    || provenance.conformerSeeds !== Array.from({ length: provenance.conformerCount }, (_, index) => index + 1).join(',')) {
    throw new TypeError('Conformer views require the existing fixed-seed ensemble scope.');
  }
  const candidateStatuses = typeof provenance.candidateStatuses === 'string' ? provenance.candidateStatuses.split(';') : [];
  const successfulSeeds = new Set();
  const statusCodeByName = new Map([['success', 1], ['conformer-unavailable', 2], ['minimization-did-not-converge', 3],
    ['nonfinite-initial-energy', 4], ['nonfinite-minimized-energy', 5], ['runtime-error', 6], ['nonfinite-energy-change', 7]]);
  for (const [index, item] of candidateStatuses.entries()) {
    const match = /^([1-4]):([a-z-]+)$/u.exec(item);
    const seed = Number(match?.[1]);
    if (!match || seed !== index + 1 || !statusCodeByName.has(match[2])
      || values.get(`Candidate seed ${seed} status code`) !== statusCodeByName.get(match[2])) {
      throw new TypeError('Conformer candidate statuses are malformed or disagree with their status codes.');
    }
    if (match[2] === 'success') successfulSeeds.add(Number(match[1]));
  }
  if (candidateStatuses.length !== provenance.conformerCount || successfulSeeds.size !== views.length
    || provenance.successfulCandidateCount !== views.length
    || views.some(view => !successfulSeeds.has(view.seed))) {
    throw new TypeError('Conformer views must match exactly the successful candidate statuses.');
  }
  for (const view of views) {
    const candidateMetrics = [
      [`Candidate seed ${view.seed} status code`, 1],
      [`Candidate seed ${view.seed} initial energy`, view.initialEnergy],
      [`Candidate seed ${view.seed} minimized energy`, view.minimizedEnergy],
      [`Candidate seed ${view.seed} energy change`, view.energyChange],
      [`Candidate seed ${view.seed} minimizer return code`, 0],
    ];
    if (candidateMetrics.some(([label, expected]) => values.get(label) !== expected)) {
      throw new TypeError(`Conformer view seed ${view.seed} must match its finite successful attempt metrics.`);
    }
  }
  const selectedMetrics = [
    ['Selected conformer seed', selected.seed],
    ['Selected initial total energy', selected.initialEnergy],
    ['Selected minimized total energy', selected.minimizedEnergy],
    ['Selected energy change', selected.energyChange],
    ['Selected minimizer return code', selected.minimizerReturnCode],
    ['Explicit atom count', selected.explicitAtomCount],
  ];
  if (selectedMetrics.some(([label, expected]) => values.get(label) !== expected)) {
    throw new TypeError('Selected conformer metrics must match the selected successful view.');
  }
  const lowestEnergy = Math.min(...views.map(view => view.minimizedEnergy));
  const lowestSeed = Math.min(...views.filter(view => view.minimizedEnergy === lowestEnergy).map(view => view.seed));
  if (selected.minimizedEnergy !== lowestEnergy || selected.seed !== lowestSeed) {
    throw new TypeError('The default conformer view must remain lowest energy in the successful sample, with the lowest seed breaking ties.');
  }
  return views;
}

export function selectOpenChemLibConformerView(result, key) {
  if (!result || !Array.isArray(result.conformerViews)) throw new TypeError('No successful conformer views are available.');
  const view = result.conformerViews.find(item => item.key === key);
  if (!view) throw new RangeError('Requested conformer view is not a returned successful candidate.');
  const replacements = new Map([
    ['Selected conformer seed', view.seed],
    ['Selected initial total energy', view.initialEnergy],
    ['Selected minimized total energy', view.minimizedEnergy],
    ['Selected energy change', view.energyChange],
    ['Selected minimizer return code', view.minimizerReturnCode],
    ['Explicit atom count', view.explicitAtomCount],
  ]);
  const metrics = result.metrics.map(metric => replacements.has(metric.label)
    ? { ...metric, value: replacements.get(metric.label) } : { ...metric });
  const selected = result.conformerViews.find(item => item.key === key);
  const defaultView = result.conformerViews.reduce((lowest, item) => item.minimizedEnergy < lowest.minimizedEnergy
    || (item.minimizedEnergy === lowest.minimizedEnergy && item.seed < lowest.seed) ? item : lowest);
  const views = result.conformerViews.map(item => ({ ...item, structure: { ...item.structure } }));
  const structure = { ...selected.structure };
  if (key === defaultView.key) structure.label = `Lowest minimized-energy generated candidate (seed ${selected.seed}; sampled set only)`;
  const summaryMarker = ' Displayed successful sampled candidate: seed ';
  const priorSummary = result.summary.split(summaryMarker, 1)[0];
  const suffix = `Displayed successful sampled candidate: seed ${selected.seed}; minimized energy ${selected.minimizedEnergy} kcal/mol.`;
  const boundedSummary = `${priorSummary.slice(0, Math.max(0, 1200 - suffix.length - 1))} ${suffix}`;
  return {
    ...result,
    summary: boundedSummary,
    metrics,
    structure,
    provenance: { ...result.provenance, selectedSeed: selected.seed, selectedMinimizerReturnCode: 0 },
    conformerViews: views,
    selectedConformerKey: selected.key,
  };
}

// Reduced-LJ quantities have their own units and are not molecular forceVectors.
// Snapshot the closed payload without invoking accessors or serialization hooks.
function validateShiftedLJResult(value, metrics, provenance, hasGeometry) {
  let nodes=0, chars=0;
  const active=new WeakSet();
  const invalid=()=>{throw new TypeError('Invalid bounded shifted-LJ result.');};
  function copy(v, depth) {
    if (++nodes>1024 || depth>6) return invalid();
    if (v===null || typeof v==='boolean' || (typeof v==='number' && Number.isFinite(v))) return v;
    if (typeof v==='string') { if ((chars+=v.length)>8192) return invalid(); return v; }
    if (typeof v!=='object' || active.has(v)) return invalid();
    const array=Array.isArray(v), proto=Object.getPrototypeOf(v), keys=Reflect.ownKeys(v);
    if (array ? proto!==Array.prototype : proto!==Object.prototype && proto!==null) return invalid();
    active.add(v);
    let out;
    if (array) {
      const length=Object.getOwnPropertyDescriptor(v,'length')?.value;
      if (!Number.isSafeInteger(length) || length<0 || length>32 || keys.length!==length+1) return invalid();
      out=new Array(length);
      for (let i=0;i<length;i++) {
        const d=Object.getOwnPropertyDescriptor(v,String(i));
        if (!d || !Object.hasOwn(d,'value') || !d.enumerable) return invalid();
        out[i]=copy(d.value,depth+1);
      }
    } else {
      if (keys.length>16) return invalid();
      out=Object.create(null);
      for (const key of keys) {
        if (typeof key!=='string' || ['__proto__','constructor','prototype','toJSON'].includes(key)) return invalid();
        const d=Object.getOwnPropertyDescriptor(v,key);
        if (!d || !Object.hasOwn(d,'value') || !d.enumerable) return invalid();
        out[key]=copy(d.value,depth+1);
      }
    }
    active.delete(v);
    return out;
  }
  const v=copy(value,0);
  const exact=(o,keys)=>o && !Array.isArray(o) && typeof o==='object' && Object.keys(o).length===keys.length && keys.every(k=>Object.hasOwn(o,k));
  const triple=a=>Array.isArray(a) && a.length===3 && a.every(x=>typeof x==='number' && Number.isFinite(x) && Math.fround(x)===x);
  const id=s=>typeof s==='string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/.test(s);
  const info=s=>typeof s==='string' && s.length<=96 && !/[\p{Cc}\p{Zl}\p{Zp}]/u.test(s);
  const convention='full-neighbor-list; half pair sum; potential shifted to zero at cutoff';
  if (hasGeometry || !exact(v,['schema','state','sourceId','inputSHA256','model','units','energyConvention','evaluatedPositions','evaluatedParameters','energy','forces','runtime']) ||
    v.schema!==1 || v.state!=='completed' || typeof v.sourceId!=='string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(v.sourceId) ||
    typeof v.inputSHA256!=='string' || !/^[0-9a-f]{64}$/.test(v.inputSHA256) || v.model!=='lj-cut-shifted' || v.units!=='reduced-lj' ||
    v.energyConvention!==convention || typeof v.energy!=='number' || !Number.isFinite(v.energy) ||
    !exact(v.evaluatedParameters,['epsilon','sigma','cutoff','box']) || !triple(v.evaluatedParameters.box) ||
    !['epsilon','sigma','cutoff'].every(k=>typeof v.evaluatedParameters[k]==='number' && Math.fround(v.evaluatedParameters[k])===v.evaluatedParameters[k]) ||
    !Array.isArray(v.evaluatedPositions) || v.evaluatedPositions.length<2 || !Array.isArray(v.forces) || v.forces.length!==v.evaluatedPositions.length ||
    !exact(v.runtime,['engine','commit','three','execution','adapter']) || v.runtime.engine!=='webgpu-md' ||
    v.runtime.commit!=='f18e180488b6b8512ae8f858100e9d57248fe944' || v.runtime.three!=='0.181.2' ||
    v.runtime.execution!=='WebGPU compute and mapped readback' || !exact(v.runtime.adapter,['vendor','architecture','description','fallback']) ||
    !['vendor','architecture','description'].every(k=>info(v.runtime.adapter[k])) ||
    !(typeof v.runtime.adapter.fallback==='boolean' || v.runtime.adapter.fallback===null)) return invalid();
  const p=v.evaluatedParameters, ids=new Set();
  if (p.epsilon<0.5 || p.epsilon>1.5 || p.sigma<0.75 || p.sigma>1.25 || p.cutoff<2.5 || p.cutoff>3.5 ||
    p.box.some(x=>x<=0 || x>24)) return invalid();
  for (let i=0;i<v.evaluatedPositions.length;i++) {
    const pos=v.evaluatedPositions[i], force=v.forces[i];
    if (!exact(pos,['id','xyz']) || !id(pos.id) || ids.has(pos.id) || !triple(pos.xyz) ||
      pos.xyz.some((x,j)=>x<0 || x>p.box[j]) || !exact(force,['id','xyz']) || force.id!==pos.id ||
      !Array.isArray(force.xyz) || force.xyz.length!==3 || !force.xyz.every(Number.isFinite)) return invalid();
    ids.add(pos.id);
  }
  if (metrics.length!==2 || metrics[0].label!=='Shifted LJ energy' || metrics[0].value!==v.energy || metrics[0].units!=='reduced LJ energy' ||
    metrics[1].label!=='Particle count' || metrics[1].value!==ids.size || metrics[1].units!=='particles' ||
    provenance.engine!==v.runtime.engine || provenance.commit!==v.runtime.commit || provenance.three!==v.runtime.three ||
    provenance.sourceId!==v.sourceId || provenance.inputSHA256!==v.inputSHA256 || provenance.model!==v.model ||
    provenance.units!==v.units || provenance.energyConvention!==v.energyConvention || provenance.execution!==v.runtime.execution) return invalid();
  return v;
}

export function validateSolverResult(result, options = {}) {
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
  let structure = result.structure == null ? null : validateStructure(result.structure);
  const network = validateNetwork(result.network);
  if (structure && network) throw new TypeError('An adapter must return either molecular structure or network geometry, not both.');
  const sphereGeometry = validateSphereGeometry(result.sphereGeometry);
  if (sphereGeometry && (structure || network)) throw new TypeError('An adapter must return only one geometry type.');
  const forceDescriptor = Object.getOwnPropertyDescriptor(result, 'forceVectors');
  if (forceDescriptor && (!Object.hasOwn(forceDescriptor, 'value') || !forceDescriptor.enumerable)) {
    throw new TypeError('Computed force vectors must be an enumerable data property.');
  }
  const forceVectors = validateForceVectors(forceDescriptor?.value, network, structure, sphereGeometry);
  const summary = result.summary == null ? '' : cleanText(result.summary, 'Result summary', 1200);
  const provenance = validateProvenance(result.provenance, options);
  const normalized = { schema: 1, summary, metrics, structure, network, provenance };
  if (forceVectors) normalized.forceVectors = forceVectors;
  if (result.conformerViews !== undefined || result.selectedConformerKey !== undefined) {
    normalized.conformerViews = validateConformerViews(result.conformerViews, result.selectedConformerKey, structure, metrics, provenance);
    normalized.selectedConformerKey = result.selectedConformerKey;
  }
  if (result.molstarTraceViews !== undefined) {
    if (result.molstarTraceViews === null || result.molstarTraceViews === undefined) throw new TypeError('Molstar trace views must be a complete bounded record.');
    const alignedLength = metrics.find(metric => metric.label === 'Aligned length')?.value;
    if (!Number.isSafeInteger(alignedLength) || alignedLength < 1 || provenance.alignmentPairCount !== alignedLength) {
      throw new TypeError('Molstar aligned-pair count must match the retained aligned-length metric and provenance.');
    }
    normalized.molstarTraceViews = validateMolstarTraceViews(result.molstarTraceViews, structure, alignedLength);
  }
  if (sphereGeometry) normalized.sphereGeometry = sphereGeometry;
  const shiftedDescriptor=Object.getOwnPropertyDescriptor(result,'shiftedLJ');
  if (shiftedDescriptor) {
    if (!Object.hasOwn(shiftedDescriptor,'value') || !shiftedDescriptor.enumerable) throw new TypeError('Shifted-LJ output must be an enumerable data property.');
    normalized.shiftedLJ=validateShiftedLJResult(shiftedDescriptor.value,metrics,provenance,!!(structure || network || sphereGeometry || forceVectors));
  }
  if (result.rotor != null) normalized.rotor = validateRotor(result.rotor, metrics, network, structure, sphereGeometry);
  if (pairMeasurementDescriptor) {
    normalized.pairMeasurement = validatePairMeasurement(pairMeasurementDescriptor.value,
      { metrics, network, structure, sphereGeometry, provenance });
  }
  if (normalized.conformerViews && new TextEncoder().encode(JSON.stringify(normalized)).byteLength > MAX_CONFORMER_VIEW_JSON_BYTES) {
    throw new RangeError('OpenChemLib successful conformer result exceeds the 1 MB JSON limit.');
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
