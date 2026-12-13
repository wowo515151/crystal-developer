import { validateSolverResult } from '../adapter-contract.mjs';
import { validateOpenMMVersion } from './openmm-lj-contract.mjs';
import { openmmHarmonicBondRuntime as RUNTIME } from './openmm-harmonic-bond-contract.mjs';

// Energy convention, radians and native units were verified online 2026-12-07:
// https://docs.openmm.org/8.2.0/userguide/theory/02_standard_forces.html#harmonicangleforce
// https://docs.openmm.org/8.2.0/userguide/theory/01_introduction.html#units
// https://docs.openmm.org/8.2.0/api-python/generated/openmm.openmm.HarmonicAngleForce.html
// OpenMM uses E=k*(theta-theta0)^2/2, k in kJ/(mol rad^2), forces in
// kJ/(mol nm). Math.sin/cos below defines input geometry only. This production
// contract never computes a reference energy or force; actual getters supply it.
const INPUT_KEYS = Object.freeze(['mode', 'armLengthAngstrom', 'angleDegrees', 'equilibriumAngleDegrees', 'forceConstantKjMolRad2']);
const NATIVE_KEYS = Object.freeze(['energyKjMol', 'forcesKjMolNm', 'positionsAngstrom', 'openmmVersion']);
const NONEMPTY_POINTER_SLOTS = Object.freeze([0, 1, 9, 10, 11, 12, 13, 21, 22, 23]);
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
  const copy = denseDataArray(value, 9, label);
  if (!copy.every(component => typeof component === 'number' && Number.isFinite(component))) throw new TypeError(`${label} must contain nine finite numeric components.`);
  return copy;
}

export function validateOpenMMHarmonicAngleInput(value) {
  const raw = ownDataRecord(value, INPUT_KEYS, 'OpenMM harmonic-angle input');
  if (raw.mode !== 'harmonic-angle') throw new TypeError('OpenMM harmonic-angle mode must be the exact string harmonic-angle.');
  for (const [key, minimum, maximum] of [
    ['armLengthAngstrom', 0.5, 8], ['angleDegrees', 30, 150],
    ['equilibriumAngleDegrees', 10, 170], ['forceConstantKjMolRad2', 0.1, 1000],
  ]) {
    const number = raw[key];
    if (typeof number !== 'number' || !Number.isFinite(number) || number < minimum || number > maximum) {
      throw new RangeError(`${key} must be a finite number within [${minimum}, ${maximum}].`);
    }
  }
  return Object.freeze({ mode: 'harmonic-angle', armLengthAngstrom: raw.armLengthAngstrom,
    angleDegrees: raw.angleDegrees, equilibriumAngleDegrees: raw.equilibriumAngleDegrees,
    forceConstantKjMolRad2: raw.forceConstantKjMolRad2 });
}

export function openmmHarmonicAnglePositionsAngstrom(untrustedInput) {
  const request = validateOpenMMHarmonicAngleInput(untrustedInput);
  const angle = request.angleDegrees * Math.PI / 180, arm = request.armLengthAngstrom;
  return [arm, 0, 0, 0, 0, 0, arm * Math.cos(angle), arm * Math.sin(angle), 0];
}

export function openmmHarmonicAngleBridgeArrays(untrustedInput) {
  const request = validateOpenMMHarmonicAngleInput(untrustedInput);
  return [
    new Float64Array([1, 1, 1]), new Float64Array(openmmHarmonicAnglePositionsAngstrom(request)),
    new Int32Array(), new Int32Array(), new Float64Array(),
    new Int32Array(), new Int32Array(), new Float64Array(), new Float64Array(),
    new Int32Array([0]), new Int32Array([1]), new Int32Array([2]),
    new Float64Array([request.equilibriumAngleDegrees * Math.PI / 180]), new Float64Array([request.forceConstantKjMolRad2]),
    new Int32Array(), new Int32Array(), new Int32Array(), new Int32Array(), new Int32Array(), new Float64Array(), new Float64Array(),
    new Float64Array([0, 0, 0]), new Float64Array([0.3, 0.3, 0.3]), new Float64Array([0, 0, 0]),
    new Int32Array(), new Int32Array(), new Float64Array(), new Float64Array(), new Float64Array(),
    new Float64Array(), new Float64Array(),
  ];
}

export function openmmHarmonicAngleInitializeArguments(value) {
  const pointers = denseDataArray(value, 31, 'OpenMM harmonic-angle pointer layout');
  const seen = new Set();
  for (let index = 0; index < pointers.length; index += 1) {
    const pointer = pointers[index], nonempty = NONEMPTY_POINTER_SLOTS.includes(index);
    const alignment = INTEGER_POINTER_SLOTS.includes(index) ? 4 : 8;
    if (!Number.isSafeInteger(pointer) || pointer < 0 || pointer > 0x7fffffff
      || (nonempty ? pointer === 0 || pointer % alignment !== 0 : pointer !== 0)) {
      throw new TypeError('OpenMM harmonic-angle pointers must match the reviewed nonempty slots, scalar alignment and bounded offsets.');
    }
    if (nonempty) {
      if (seen.has(pointer)) throw new TypeError('OpenMM harmonic-angle nonempty buffers must have distinct pointers.');
      seen.add(pointer);
    }
  }
  // Zero-based JS argument12 / one-based C argument13 is angleCount1.
  // JS13..17 / C14..18 use p9..p13: Int32 A/B/C, Float64 theta0_rad/k.
  return [3, pointers[0], pointers[1], 0, pointers[2], pointers[3], pointers[4],
    0, pointers[5], pointers[6], pointers[7], pointers[8],
    1, pointers[9], pointers[10], pointers[11], pointers[12], pointers[13],
    0, pointers[14], pointers[15], pointers[16], pointers[17], pointers[18], pointers[19], pointers[20],
    pointers[21], pointers[22], pointers[23],
    0, pointers[24], pointers[25], pointers[26], pointers[27], pointers[28],
    0, pointers[29], pointers[30], 0.001, 0];
}

export const openmmHarmonicAngleRuntime = RUNTIME;
export const openmmHarmonicAngleMetricShape = Object.freeze([
  Object.freeze(['OpenMM harmonic-angle potential energy', 'kJ/mol']),
  ...[1, 2, 3].flatMap(site => ['X', 'Y', 'Z'].map(axis => Object.freeze([`Force on site-${site}, ${axis}`, 'kJ/(mol nm)']))),
]);

export function buildOpenMMHarmonicAngleResult(untrustedInput, untrustedNative) {
  const request = validateOpenMMHarmonicAngleInput(untrustedInput);
  const native = ownDataRecord(untrustedNative, NATIVE_KEYS, 'OpenMM harmonic-angle native output');
  if (typeof native.energyKjMol !== 'number' || !Number.isFinite(native.energyKjMol)) throw new TypeError('OpenMM harmonic-angle native energy must be finite.');
  const forces = finiteVector(native.forcesKjMolNm, 'OpenMM harmonic-angle native forces');
  const positions = finiteVector(native.positionsAngstrom, 'OpenMM harmonic-angle native positions');
  if (typeof native.openmmVersion !== 'string') throw new TypeError('OpenMM runtime version must be returned as text.');
  const version = validateOpenMMVersion(native.openmmVersion);
  const supplied = openmmHarmonicAnglePositionsAngstrom(request);
  if (positions.some((number, index) => Math.abs(number - supplied[index]) > 1e-8)) {
    throw new RangeError('OpenMM harmonic-angle native positions do not preserve the caller-defined single-point scaffold.');
  }
  const values = [native.energyKjMol, ...forces];
  return validateSolverResult({
    summary: `OpenMM ${version} Reference platform returned energy and all nine force components for one explicitly supplied three-site harmonic-angle interaction at fixed geometry. Parameters use the OpenMM half-k convention; no chemical parameterization, minimization or dynamics is inferred.`,
    metrics: openmmHarmonicAngleMetricShape.map(([label, units], index) => ({ label, value: values[index], units })),
    structure: null,
    forceVectors: { units: 'kJ/(mol nm)', sites: [0, 1, 2].map(siteIndex => ({
      siteIndex, siteLabel: `site-${siteIndex + 1}`, vector: forces.slice(siteIndex * 3, siteIndex * 3 + 3),
    })) },
    network: {
      label: 'OpenMM three-site explicit harmonic-angle interaction',
      nodeCoordinatesAngstrom: [positions.slice(0, 3), positions.slice(3, 6), positions.slice(6, 9)],
      nodeLabels: ['site-1', 'site-2', 'site-3'], edges: [[0, 1], [1, 2]], nodeValues: null,
      nodeValueMeaning: '',
      coordinatesMeaning: 'Actual native position getter values matching the caller-defined Angstrom scaffold; no optimization or dynamics.',
      edgeMeaning: 'Two arms of one explicitly supplied generic angle at site-2; not inferred chemistry or chemical bond assignments.',
    },
    provenance: {
      engine: 'OpenMM', version, openmmVersion: version, platform: 'Reference',
      license: 'OpenMM MIT; Molarium Apache-2.0 notices included', source: RUNTIME.reviewedBridgeSource,
      wrapperSha256: RUNTIME.wrapperSha256, wasmSha256: RUNTIME.wasmSha256, sourceAssetCorrespondence: false,
      method: 'Explicit three-site HarmonicAngleForce single point with the OpenMM half-k convention',
      units: 'potential energy kJ/mol; forces kJ/(mol nm); native getter coordinates angstrom',
      scope: 'Generic supplied angle only; no atom typing, physical molecular accuracy, minimization or molecular dynamics.',
      inputMode: request.mode, siteCount: 3, angleCount: 1,
      armLengthAngstrom: request.armLengthAngstrom, angleDegrees: request.angleDegrees,
      equilibriumAngleDegrees: request.equilibriumAngleDegrees, forceConstantKjMolRad2: request.forceConstantKjMolRad2,
      nonbondedIsolation: 'Zero charges and zero LJ epsilon, fixed positive sigma0.3nm; other interaction counts and implicit solvent disabled.',
      bridgeEvidence: 'Pinned asset identity and this request do not establish source-to-asset correspondence or general nonzero-angle capability.',
    },
  });
}

export function validateOpenMMHarmonicAngleReply(value, untrustedInput) {
  ownDataRecord(value, ['schema', 'summary', 'metrics', 'structure', 'network', 'provenance', 'forceVectors'], 'OpenMM harmonic-angle reply');
  if (value.schema !== 1 || value.structure !== null) throw new TypeError('OpenMM harmonic-angle reply requires schema1 and null structure.');
  const metrics = denseDataArray(value.metrics, 10, 'OpenMM harmonic-angle reply metrics');
  for (const metric of metrics) ownDataRecord(metric, ['label', 'value', 'units'], 'OpenMM harmonic-angle reply metric');
  ownDataRecord(value.network, ['label', 'nodeCoordinatesAngstrom', 'nodeLabels', 'edges', 'nodeValues',
    'nodeValueMeaning', 'edgeMeaning', 'coordinatesMeaning'], 'OpenMM harmonic-angle reply network');
  if (value.network.nodeValues !== null) throw new TypeError('OpenMM harmonic-angle reply cannot include node scores.');
  const rows = denseDataArray(value.network.nodeCoordinatesAngstrom, 3, 'OpenMM harmonic-angle reply coordinates');
  const coordinates = rows.flatMap(point => denseDataArray(point, 3, 'OpenMM harmonic-angle reply coordinate triple'));
  const labels = denseDataArray(value.network.nodeLabels, 3, 'OpenMM harmonic-angle reply labels');
  const edges = denseDataArray(value.network.edges, 2, 'OpenMM harmonic-angle reply edges');
  const pairs = edges.map(edge => denseDataArray(edge, 2, 'OpenMM harmonic-angle reply edge'));
  const provenanceKeys = ['engine', 'version', 'openmmVersion', 'platform', 'license', 'source', 'wrapperSha256', 'wasmSha256',
    'sourceAssetCorrespondence', 'method', 'units', 'scope', 'inputMode', 'siteCount', 'angleCount', 'armLengthAngstrom',
    'angleDegrees', 'equilibriumAngleDegrees', 'forceConstantKjMolRad2', 'nonbondedIsolation', 'bridgeEvidence'];
  ownDataRecord(value.provenance, provenanceKeys, 'OpenMM harmonic-angle reply provenance');
  const result = validateSolverResult(value);
  const expected = buildOpenMMHarmonicAngleResult(untrustedInput, {
    energyKjMol: result.metrics[0].value, forcesKjMolNm: result.metrics.slice(1).map(metric => metric.value),
    positionsAngstrom: coordinates, openmmVersion: result.provenance.openmmVersion,
  });
  if (JSON.stringify(result.forceVectors) !== JSON.stringify(expected.forceVectors)) {
    throw new TypeError('OpenMM harmonic-angle force vectors must preserve the native metric components and site order.');
  }
  for (let index = 0; index < 10; index += 1) {
    if (result.metrics[index].label !== expected.metrics[index].label || result.metrics[index].units !== expected.metrics[index].units) {
      throw new TypeError('OpenMM harmonic-angle reply metric labels, units or order are invalid.');
    }
  }
  if (labels.some((label, index) => label !== `site-${index + 1}`)
    || pairs[0][0] !== 0 || pairs[0][1] !== 1 || pairs[1][0] !== 1 || pairs[1][1] !== 2) {
    throw new TypeError('OpenMM harmonic-angle reply must preserve three generic labels and the two angle-arm edges.');
  }
  for (const key of ['label', 'nodeValueMeaning', 'coordinatesMeaning', 'edgeMeaning']) {
    if (result.network[key] !== expected.network[key]) throw new TypeError('OpenMM harmonic-angle reply geometry meaning is invalid.');
  }
  if (result.summary !== expected.summary || provenanceKeys.some(key => result.provenance[key] !== expected.provenance[key])) {
    throw new TypeError('OpenMM harmonic-angle reply provenance or scope does not match the request.');
  }
  // Rebuilding validates native-value transport and meaning, not agreement with
  // a force law. The independent hosted reference gate must check the physics.
  return result;
}

export const openmmHarmonicAngleInputLimits = Object.freeze({
  exactKeys: INPUT_KEYS, mode: 'harmonic-angle', armLengthAngstromMin: 0.5, armLengthAngstromMax: 8,
  angleDegreesMin: 30, angleDegreesMax: 150, equilibriumAngleDegreesMin: 10, equilibriumAngleDegreesMax: 170,
  forceConstantKjMolRad2Min: 0.1, forceConstantKjMolRad2Max: 1000, ordinaryOwnDataOnly: true, proxyTrapResistance: false,
});
