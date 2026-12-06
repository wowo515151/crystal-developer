export const ENGINE_SOURCE_COMMIT = '3088b479680b0a7802a3f6883936052c08771470';
export const DEFAULT_K = 1.75;
export const REFERENCE_CASES = Object.freeze([
  Object.freeze({ distanceAngstrom: 0.735, k: 1.75, energiesEV: Object.freeze([-17.580175452989646, 4.526852875693782]), gapEV: 22.107028328683427 }),
  Object.freeze({ distanceAngstrom: 0.8, k: 1.75, energiesEV: Object.freeze([-17.408649651254084, 1.441706722160577]), gapEV: 18.850356373414662 }),
  Object.freeze({ distanceAngstrom: 0.735, k: 1, energiesEV: Object.freeze([-13.6, -13.6]), gapEV: 0 }),
]);
export const TOLERANCE = Object.freeze({ orbitalEnergyEV: 2e-6, gapEV: 4e-6, defaultK0EV: 2e-6 });

export function requestAt(distanceAngstrom, k = DEFAULT_K, api = 'eht_calculate') {
  return {
    elementsJson: '[1,1]',
    coordsFlatJson: JSON.stringify([0, 0, 0, distanceAngstrom, 0, 0]),
    k,
    api,
  };
}

export function parseRequest(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('request_object_required');
  const allowed = new Set(['elementsJson', 'coordsFlatJson', 'k', 'api']);
  if (Object.keys(value).some(key => !allowed.has(key)) || Object.keys(value).length !== allowed.size) throw new TypeError('request_fields_rejected');
  if (typeof value.elementsJson !== 'string' || value.elementsJson.length > 128 || value.elementsJson !== '[1,1]') throw new TypeError('h2_atomic_numbers_required');
  if (typeof value.coordsFlatJson !== 'string' || value.coordsFlatJson.length > 512) throw new TypeError('coordinate_json_rejected');
  let coordinates;
  try { coordinates = JSON.parse(value.coordsFlatJson); } catch { throw new TypeError('coordinate_json_invalid'); }
  if (!Array.isArray(coordinates) || coordinates.length !== 6 || coordinates.some(number => typeof number !== 'number' || !Number.isFinite(number))) throw new TypeError('h2_coordinates_invalid');
  const [x1, y1, z1, x2, y2, z2] = coordinates;
  if (Math.abs(y1) > 1e-12 || Math.abs(z1) > 1e-12 || Math.abs(y2) > 1e-12 || Math.abs(z2) > 1e-12 || Math.abs(x1) > 1e-12) throw new TypeError('horizontal_h2_geometry_required');
  const distanceAngstrom = x2 - x1;
  if (!(distanceAngstrom >= 0.5 && distanceAngstrom <= 1.5)) throw new TypeError('h2_distance_out_of_bounds');
  if (![0, 1, DEFAULT_K].includes(value.k)) throw new TypeError('k_value_not_predeclared');
  if (!['eht_calculate', 'solve_eht'].includes(value.api)) throw new TypeError('api_name_not_allowlisted');
  return { elementsJson: value.elementsJson, coordsFlatJson: value.coordsFlatJson, coordinates, distanceAngstrom, k: value.k, api: value.api };
}

export function normalizeResult(rawJson, request) {
  const input = parseRequest(request);
  if (typeof rawJson !== 'string' || rawJson.length > 64 * 1024) throw new TypeError('engine_result_not_bounded_json_string');
  let result;
  try { result = JSON.parse(rawJson); } catch { throw new TypeError('engine_json_result_invalid'); }
  if (!result || typeof result !== 'object' || Array.isArray(result) || result.error) throw new TypeError('engine_reported_error');
  const energies = result.energies;
  if (!Array.isArray(energies) || energies.length !== 2 || energies.some(value => typeof value !== 'number' || !Number.isFinite(value)) || energies[0] > energies[1]) throw new TypeError('orbital_energies_invalid');
  if (result.n_electrons !== 2 || !Number.isFinite(result.gap) || !Number.isFinite(result.homo_energy) || !Number.isFinite(result.lumo_energy)) throw new TypeError('eht_result_fields_invalid');
  if (Math.abs(result.energies[0] - result.homo_energy) > 1e-8 || Math.abs(result.energies[1] - result.lumo_energy) > 1e-8 || Math.abs(result.lumo_energy - result.homo_energy - result.gap) > 1e-7) throw new TypeError('eht_result_consistency_invalid');
  return { method: 'Extended Hückel Theory (EHT)', units: 'eV', distanceAngstrom: input.distanceAngstrom, k: input.k === 0 ? DEFAULT_K : input.k, api: input.api, energiesEV: energies, homoEV: result.homo_energy, lumoEV: result.lumo_energy, gapEV: result.gap, electronCount: result.n_electrons };
}

export function compareReference(observed, reference) {
  const tolerance = reference.k === 0 ? TOLERANCE.defaultK0EV : TOLERANCE.orbitalEnergyEV;
  const energiesPass = observed.energiesEV.length === 2 && observed.energiesEV.every((value, index) => Math.abs(value - reference.energiesEV[index]) <= tolerance);
  const gapPass = Math.abs(observed.gapEV - reference.gapEV) <= TOLERANCE.gapEV;
  return { pass: energiesPass && gapPass, energiesPass, gapPass, maxEnergyDeltaEV: Math.max(...observed.energiesEV.map((value, index) => Math.abs(value - reference.energiesEV[index]))), gapDeltaEV: Math.abs(observed.gapEV - reference.gapEV) };
}
