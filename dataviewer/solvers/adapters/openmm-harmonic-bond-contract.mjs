import { validateSolverResult } from '../adapter-contract.mjs';
import { validateOpenMMVersion } from './openmm-lj-contract.mjs';

// Online verification was performed on 2026-12-07 against official OpenMM8.2:
// theory19.1 https://docs.openmm.org/8.2.0/userguide/theory/02_standard_forces.html
// units18.2 https://docs.openmm.org/8.2.0/userguide/theory/01_introduction.html
// addBond https://docs.openmm.org/8.2.0/api-python/generated/openmm.openmm.HarmonicBondForce.html
// The documented convention is E=k*(r_nm-r0_nm)^2/2, k in kJ/(mol nm^2).
// Native Cartesian forces use the negative gradient with respect to nm. This
// module marshals and validates native values; it does not calculate an energy
// or force, and the documentation does not attest the pinned bridge binary.

const INPUT_KEYS = Object.freeze(['mode', 'separationAngstrom', 'equilibriumDistanceNm', 'forceConstantKjMolNm2']);
const NATIVE_KEYS = Object.freeze(['energyKjMol', 'forcesKjMolNm', 'positionsAngstrom', 'openmmVersion']);
const NONEMPTY_POINTER_SLOTS = Object.freeze([0, 1, 5, 6, 7, 8, 21, 22, 23]);
const INTEGER_POINTER_SLOTS = Object.freeze([2, 3, 5, 6, 9, 10, 11, 14, 15, 16, 17, 18, 24, 25]);

function ownDataRecord(value, expected, label) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) {
    throw new TypeError(`${label} must be an ordinary JSON data object.`);
  }
  const keys = Reflect.ownKeys(value);
  if (keys.length !== expected.length || keys.some(key => typeof key !== 'string' || !expected.includes(key))) {
    throw new TypeError(`${label} must contain exactly: ${expected.join(', ')}.`);
  }
  const copy = Object.create(null);
  for (const key of expected) {
    const descriptor = Object.getOwnPropertyDescriptor(value, key);
    if (!descriptor || !Object.hasOwn(descriptor, 'value') || !descriptor.enumerable) {
      throw new TypeError(`${label} fields must be own enumerable data properties.`);
    }
    copy[key] = descriptor.value;
  }
  return copy;
}

function denseDataArray(value, length, label) {
  if (!Array.isArray(value) || Object.getPrototypeOf(value) !== Array.prototype) throw new TypeError(`${label} must be an ordinary array.`);
  const descriptor = Object.getOwnPropertyDescriptor(value, 'length');
  if (!descriptor || descriptor.value !== length || Reflect.ownKeys(value).length !== length + 1) {
    throw new TypeError(`${label} must be a dense array of exactly ${length} values without extra properties.`);
  }
  const copy = new Array(length);
  for (let index = 0; index < length; index += 1) {
    const item = Object.getOwnPropertyDescriptor(value, String(index));
    if (!item || !Object.hasOwn(item, 'value') || !item.enumerable) throw new TypeError(`${label} entries must be own enumerable data properties.`);
    copy[index] = item.value;
  }
  return copy;
}

function finiteVector(value, label) {
  const copy = denseDataArray(value, 6, label);
  if (!copy.every(component => typeof component === 'number' && Number.isFinite(component))) throw new TypeError(`${label} must contain six finite numeric components.`);
  return copy;
}

function returnedVersion(value) {
  if (typeof value !== 'string') throw new TypeError('OpenMM runtime version must be returned as text.');
  return validateOpenMMVersion(value);
}

export function validateOpenMMHarmonicBondInput(value) {
  const raw = ownDataRecord(value, INPUT_KEYS, 'OpenMM harmonic-bond input');
  if (raw.mode !== 'harmonic-bond') throw new TypeError('OpenMM harmonic-bond mode must be the exact string harmonic-bond.');
  for (const [key, minimum, maximum] of [
    ['separationAngstrom', 0.5, 8], ['equilibriumDistanceNm', 0.05, 0.8], ['forceConstantKjMolNm2', 0.1, 1000],
  ]) {
    const number = raw[key];
    if (typeof number !== 'number' || !Number.isFinite(number) || number < minimum || number > maximum) {
      throw new RangeError(`${key} must be a finite number within [${minimum}, ${maximum}].`);
    }
  }
  return Object.freeze({ mode: 'harmonic-bond', separationAngstrom: raw.separationAngstrom,
    equilibriumDistanceNm: raw.equilibriumDistanceNm, forceConstantKjMolNm2: raw.forceConstantKjMolNm2 });
}

export function openmmHarmonicBondPositionsAngstrom(untrustedInput) {
  const request = validateOpenMMHarmonicBondInput(untrustedInput);
  return [-request.separationAngstrom / 2, 0, 0, request.separationAngstrom / 2, 0, 0];
}

export function openmmHarmonicBondBridgeArrays(untrustedInput) {
  const request = validateOpenMMHarmonicBondInput(untrustedInput);
  return [
    new Float64Array([1, 1]), new Float64Array(openmmHarmonicBondPositionsAngstrom(request)),
    new Int32Array(), new Int32Array(), new Float64Array(),
    new Int32Array([0]), new Int32Array([1]),
    new Float64Array([request.equilibriumDistanceNm]), new Float64Array([request.forceConstantKjMolNm2]),
    new Int32Array(), new Int32Array(), new Int32Array(), new Float64Array(), new Float64Array(),
    new Int32Array(), new Int32Array(), new Int32Array(), new Int32Array(), new Int32Array(), new Float64Array(), new Float64Array(),
    new Float64Array([0, 0]), new Float64Array([0.3, 0.3]), new Float64Array([0, 0]),
    new Int32Array(), new Int32Array(), new Float64Array(), new Float64Array(), new Float64Array(),
    new Float64Array(), new Float64Array(),
  ];
}

export function openmmHarmonicBondInitializeArguments(value) {
  const pointers = denseDataArray(value, 31, 'OpenMM harmonic-bond pointer layout');
  const seen = new Set();
  for (let index = 0; index < pointers.length; index += 1) {
    const pointer = pointers[index];
    const nonempty = NONEMPTY_POINTER_SLOTS.includes(index);
    const alignment = INTEGER_POINTER_SLOTS.includes(index) ? 4 : 8;
    if (!Number.isSafeInteger(pointer) || pointer < 0 || pointer > 0x7fffffff
      || (nonempty ? pointer === 0 || pointer % alignment !== 0 : pointer !== 0)) {
      throw new TypeError('OpenMM harmonic-bond pointers must match the reviewed nonempty slots, scalar alignment and bounded offsets.');
    }
    if (nonempty) {
      if (seen.has(pointer)) throw new TypeError('OpenMM harmonic-bond nonempty buffers must have distinct pointers.');
      seen.add(pointer);
    }
  }
  // One-based C argument8 is bondCount1; zero-based slots p5-p8 are the
  // atom indices, equilibrium length in nm and half-k-convention coefficient.
  return [2, pointers[0], pointers[1], 0, pointers[2], pointers[3], pointers[4],
    1, pointers[5], pointers[6], pointers[7], pointers[8],
    0, pointers[9], pointers[10], pointers[11], pointers[12], pointers[13],
    0, pointers[14], pointers[15], pointers[16], pointers[17], pointers[18], pointers[19], pointers[20],
    pointers[21], pointers[22], pointers[23],
    0, pointers[24], pointers[25], pointers[26], pointers[27], pointers[28],
    0, pointers[29], pointers[30], 0.001, 0];
}

export const openmmHarmonicBondRuntime = Object.freeze({
  directory: '../../../assets/solvers/openmm-molarium-v1.0.0/',
  wrapperBytes: 10827, wrapperSha256: 'a6eb81f1839ce85fe04e652bfad9bcf5fa5505eebb0ea7ccda47497b739f7e2e',
  wasmBytes: 905839, wasmSha256: '94e0ec3e81b6d26f52e7e42cfc823e4fcf970ebe428f497aa66db6e64d4bd307',
  reviewedBridgeSource: 'https://github.com/rafwiewiora/molarium/blob/f362735706a3455ab37f2a16d94acf9cbbccdc2e/openmm/molarium_openmm.cpp',
  sourceAssetCorrespondence: false,
});

export const openmmHarmonicBondMetricShape = Object.freeze([
  Object.freeze(['OpenMM harmonic-bond potential energy', 'kJ/mol']),
  Object.freeze(['Force on left site, X', 'kJ/(mol nm)']),
  Object.freeze(['Force on left site, Y', 'kJ/(mol nm)']),
  Object.freeze(['Force on left site, Z', 'kJ/(mol nm)']),
  Object.freeze(['Force on right site, X', 'kJ/(mol nm)']),
  Object.freeze(['Force on right site, Y', 'kJ/(mol nm)']),
  Object.freeze(['Force on right site, Z', 'kJ/(mol nm)']),
]);

export function buildOpenMMHarmonicBondResult(untrustedInput, untrustedNative) {
  const request = validateOpenMMHarmonicBondInput(untrustedInput);
  const native = ownDataRecord(untrustedNative, NATIVE_KEYS, 'OpenMM harmonic-bond native output');
  if (typeof native.energyKjMol !== 'number' || !Number.isFinite(native.energyKjMol)) throw new TypeError('OpenMM harmonic-bond native energy must be finite.');
  const forces = finiteVector(native.forcesKjMolNm, 'OpenMM harmonic-bond native forces');
  const positions = finiteVector(native.positionsAngstrom, 'OpenMM harmonic-bond native positions');
  const version = returnedVersion(native.openmmVersion);
  const supplied = openmmHarmonicBondPositionsAngstrom(request);
  if (positions.some((value, index) => Math.abs(value - supplied[index]) > 1e-8)) {
    throw new RangeError('OpenMM harmonic-bond native positions do not preserve the supplied single-point coordinates.');
  }
  const balance = [forces[0] + forces[3], forces[1] + forces[4], forces[2] + forces[5]];
  if (!balance.every(Number.isFinite)) throw new TypeError('OpenMM harmonic-bond force-balance diagnostics are non-finite.');
  const values = [native.energyKjMol, ...forces];
  return validateSolverResult({
    summary: `OpenMM ${version} Reference platform returned energy and all six force components for one explicitly supplied two-site harmonic interaction at fixed geometry. Parameters use the OpenMM half-k convention; no chemical parameterization, minimization or dynamics is inferred.`,
    metrics: openmmHarmonicBondMetricShape.map(([label, units], index) => ({ label, value: values[index], units })),
    structure: null,
    forceVectors: { units: 'kJ/(mol nm)', sites: [0, 1].map(siteIndex => ({
      siteIndex, siteLabel: `site-${siteIndex + 1}`, vector: forces.slice(siteIndex * 3, siteIndex * 3 + 3),
    })) },
    network: {
      label: 'OpenMM two-site explicit harmonic interaction',
      nodeCoordinatesAngstrom: [positions.slice(0, 3), positions.slice(3, 6)],
      nodeLabels: ['site-1', 'site-2'], edges: [[0, 1]], nodeValues: null,
      nodeValueMeaning: '',
      coordinatesMeaning: 'Actual native position getter values matching the centered supplied Angstrom points; no optimization or dynamics.',
      edgeMeaning: 'One explicitly supplied generic harmonic interaction; not inferred chemistry or a chemical bond assignment.',
    },
    provenance: {
      engine: 'OpenMM', version, openmmVersion: version, platform: 'Reference',
      license: 'OpenMM MIT; Molarium Apache-2.0 notices included',
      source: openmmHarmonicBondRuntime.reviewedBridgeSource,
      wrapperSha256: openmmHarmonicBondRuntime.wrapperSha256, wasmSha256: openmmHarmonicBondRuntime.wasmSha256,
      sourceAssetCorrespondence: false,
      method: 'Explicit two-site HarmonicBondForce single point with the OpenMM half-k convention',
      units: 'potential energy kJ/mol; forces kJ/(mol nm); native getter coordinates angstrom',
      scope: 'Generic supplied interaction only; no atom typing, physical molecular accuracy, minimization or molecular dynamics.',
      inputMode: request.mode, siteCount: 2, bondCount: 1,
      equilibriumDistanceNm: request.equilibriumDistanceNm, forceConstantKjMolNm2: request.forceConstantKjMolNm2,
      nonbondedIsolation: 'Zero charges and zero LJ epsilon, fixed positive sigma0.3nm; other interaction counts and implicit solvent disabled.',
      forceBalanceXKjMolNm: balance[0], forceBalanceYKjMolNm: balance[1], forceBalanceZKjMolNm: balance[2],
      bridgeEvidence: 'Pinned asset identity and this request do not establish source-to-asset correspondence or general nonzero-bond capability.',
    },
  });
}

export function validateOpenMMHarmonicBondReply(value, untrustedInput) {
  ownDataRecord(value, ['schema', 'summary', 'metrics', 'structure', 'network', 'provenance', 'forceVectors'], 'OpenMM harmonic-bond reply');
  if (value.schema !== 1 || value.structure !== null) throw new TypeError('OpenMM harmonic-bond reply requires schema1 and null structure.');
  const metrics = denseDataArray(value.metrics, 7, 'OpenMM harmonic-bond reply metrics');
  for (const metric of metrics) ownDataRecord(metric, ['label', 'value', 'units'], 'OpenMM harmonic-bond reply metric');
  ownDataRecord(value.network, ['label', 'nodeCoordinatesAngstrom', 'nodeLabels', 'edges', 'nodeValues',
    'nodeValueMeaning', 'edgeMeaning', 'coordinatesMeaning'], 'OpenMM harmonic-bond reply network');
  if (value.network.nodeValues !== null) throw new TypeError('OpenMM harmonic-bond reply cannot include node scores.');
  const coordinateRows = denseDataArray(value.network.nodeCoordinatesAngstrom, 2, 'OpenMM harmonic-bond reply coordinates');
  const coordinates = coordinateRows.flatMap(point => denseDataArray(point, 3, 'OpenMM harmonic-bond reply coordinate triple'));
  const labels = denseDataArray(value.network.nodeLabels, 2, 'OpenMM harmonic-bond reply labels');
  const edges = denseDataArray(value.network.edges, 1, 'OpenMM harmonic-bond reply edges');
  const edge = denseDataArray(edges[0], 2, 'OpenMM harmonic-bond reply edge');
  const provenanceKeys = ['engine', 'version', 'openmmVersion', 'platform', 'license', 'source', 'wrapperSha256', 'wasmSha256',
    'sourceAssetCorrespondence', 'method', 'units', 'scope', 'inputMode', 'siteCount', 'bondCount', 'equilibriumDistanceNm',
    'forceConstantKjMolNm2', 'nonbondedIsolation', 'forceBalanceXKjMolNm', 'forceBalanceYKjMolNm', 'forceBalanceZKjMolNm', 'bridgeEvidence'];
  ownDataRecord(value.provenance, provenanceKeys, 'OpenMM harmonic-bond reply provenance');
  const result = validateSolverResult(value);
  const expected = buildOpenMMHarmonicBondResult(untrustedInput, {
    energyKjMol: result.metrics[0].value, forcesKjMolNm: result.metrics.slice(1).map(metric => metric.value),
    positionsAngstrom: coordinates, openmmVersion: result.provenance.openmmVersion,
  });
  if (JSON.stringify(result.forceVectors) !== JSON.stringify(expected.forceVectors)) {
    throw new TypeError('OpenMM harmonic-bond force vectors must preserve the native metric components and site order.');
  }
  for (let index = 0; index < 7; index += 1) {
    if (result.metrics[index].label !== expected.metrics[index].label || result.metrics[index].units !== expected.metrics[index].units) {
      throw new TypeError('OpenMM harmonic-bond reply metric labels, units or order are invalid.');
    }
  }
  if (labels[0] !== 'site-1' || labels[1] !== 'site-2' || edge[0] !== 0 || edge[1] !== 1) {
    throw new TypeError('OpenMM harmonic-bond reply must preserve the two generic labels and explicit interaction edge.');
  }
  for (const key of ['label', 'nodeValueMeaning', 'coordinatesMeaning', 'edgeMeaning']) {
    if (result.network[key] !== expected.network[key]) throw new TypeError('OpenMM harmonic-bond reply geometry meaning is invalid.');
  }
  if (result.summary !== expected.summary || provenanceKeys.some(key => result.provenance[key] !== expected.provenance[key])) {
    throw new TypeError('OpenMM harmonic-bond reply provenance or scope does not match the request.');
  }
  // Rebuilding only checks native-value transport, shape and declared meaning.
  // No harmonic equation is evaluated and no energy/force is replaced here.
  return result;
}

export const openmmHarmonicBondInputLimits = Object.freeze({
  exactKeys: INPUT_KEYS, mode: 'harmonic-bond', separationAngstromMin: 0.5, separationAngstromMax: 8,
  equilibriumDistanceNmMin: 0.05, equilibriumDistanceNmMax: 0.8,
  forceConstantKjMolNm2Min: 0.1, forceConstantKjMolNm2Max: 1000,
  ordinaryOwnDataOnly: true, proxyTrapResistance: false,
});
