import { pairPositionsAngstrom, validateRequest } from './request-contract.mjs';

export function ljBridgeArrays(untrustedRequest) {
  const request = validateRequest(untrustedRequest);
  return [
    new Float64Array([1, 1]), // particle masses (amu)
    new Float64Array(pairPositionsAngstrom(request.separationAngstrom)),
    new Int32Array(), new Int32Array(), new Float64Array(), // constraints: i, j, distance_nm
    new Int32Array(), new Int32Array(), new Float64Array(), new Float64Array(), // bonds: i, j, r0_nm, k_kj_nm2
    new Int32Array(), new Int32Array(), new Int32Array(), new Float64Array(), new Float64Array(), // angles: i, j, k, theta0_rad, k_kj_rad2
    new Int32Array(), new Int32Array(), new Int32Array(), new Int32Array(), new Int32Array(), new Float64Array(), new Float64Array(), // torsions: i, j, k, l, periodicity, phase_rad, k_kj
    new Float64Array([0, 0]), new Float64Array([request.sigmaNm, request.sigmaNm]), new Float64Array([request.epsilonKjMol, request.epsilonKjMol]), // nonbonded charge_e, sigma_nm, epsilon_kj
    new Int32Array(), new Int32Array(), new Float64Array(), new Float64Array(), new Float64Array(), // exceptions: i, j, chargeprod_e2, sigma_nm, epsilon_kj
    new Float64Array(), new Float64Array(), // optional implicit solvent radius and scale
  ];
}

export function initializeArguments(p) {
  if (!Array.isArray(p) || p.length !== 31) throw new TypeError('OpenMM bridge requires the reviewed 31-pointer layout.');
  return [
    2, p[0], p[1],
    0, p[2], p[3], p[4],
    0, p[5], p[6], p[7], p[8],
    0, p[9], p[10], p[11], p[12], p[13],
    0, p[14], p[15], p[16], p[17], p[18], p[19], p[20],
    p[21], p[22], p[23],
    0, p[24], p[25], p[26], p[27], p[28],
    0, p[29], p[30], 0.001, 0,
  ];
}
