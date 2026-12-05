/* Copyright (c) 2026 Warren
 * SPDX-License-Identifier: GPL-3.0-or-later
 * The OCC adapter and browser runtime glue use the selected GPL-3.0-or-later route.
 */
const MAX_ATOMS = 30;
const MAX_COORDINATE = 100;
const MAX_RUNTIME_MS = 120_000;
const ALLOWED_ELEMENTS = new Set(['H', 'C', 'N', 'O', 'F', 'Si', 'P', 'S', 'Cl', 'Br', 'I']);
const ATOMIC_NUMBERS = { H: 1, C: 6, N: 7, O: 8, F: 9, Si: 14, P: 15, S: 16, Cl: 17, Br: 35, I: 53 };

export function validateGeometryInput(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw new TypeError('Input must be a JSON object.');
  for (const key of Object.keys(input)) if (!['geometry', 'charge', 'uhf'].includes(key)) throw new TypeError(`Unsupported GFN2 input field: ${key}.`);
  const geometry = input?.geometry;
  if (!geometry || typeof geometry !== 'object' || Array.isArray(geometry)) throw new TypeError('Input must include a geometry object.');
  for (const key of Object.keys(geometry)) if (!['elements', 'coordinates', 'coordinateUnits'].includes(key)) throw new TypeError(`Unsupported geometry field: ${key}.`);
  const { elements, coordinates } = geometry;
  if (!Array.isArray(elements) || elements.length < 1 || elements.length > MAX_ATOMS) {
    throw new RangeError(`Geometry must contain between 1 and ${MAX_ATOMS} atoms.`);
  }
  if (!elements.every(element => typeof element === 'string' && ALLOWED_ELEMENTS.has(element))) {
    throw new TypeError('Geometry contains an element outside this pilot’s conservative common-element set.');
  }
  if (elements.reduce((sum, element) => sum + ATOMIC_NUMBERS[element], 0) % 2 !== 0) throw new TypeError('Odd-electron inputs are not accepted by this closed-shell adapter.');
  if (!Array.isArray(coordinates) || coordinates.length !== 3 * elements.length || !coordinates.every(Number.isFinite)) {
    throw new TypeError('Coordinates must be a finite, flat numeric array with three values per atom.');
  }
  if (coordinates.some(value => Math.abs(value) > MAX_COORDINATE)) throw new RangeError(`Coordinates must lie within ±${MAX_COORDINATE} angstrom.`);
  const charge = input.charge ?? 0;
  if (charge !== 0) throw new RangeError('This first browser pilot accepts neutral geometries only.');
  const uhf = input.uhf ?? 0;
  if (uhf !== 0) throw new RangeError('This adapter accepts closed-shell inputs only (uhf must be 0).');
  const coordinateUnits = geometry.coordinateUnits ?? 'angstrom';
  if (coordinateUnits !== 'angstrom') throw new TypeError('Input coordinates must be in angstrom.');
  return { geometry: { elements: [...elements], coordinates: new Float64Array(coordinates) }, charge, uhf };
}

function makeXyz(elements, coordinates) {
  if (!(coordinates instanceof Float64Array || Array.isArray(coordinates)) || coordinates.length !== 3 * elements.length) {
    throw new TypeError('GFN2 returned coordinates with an unexpected shape.');
  }
  const values = Array.from(coordinates);
  if (!values.every(Number.isFinite)) throw new TypeError('GFN2 returned non-finite coordinates.');
  return [String(elements.length), 'OCC GFN2-xTB optimized geometry', ...elements.map((element, i) =>
    `${element} ${values[3 * i].toFixed(8)} ${values[3 * i + 1].toFixed(8)} ${values[3 * i + 2].toFixed(8)}`)].join('\n');
}

function safeReferenceFixture(value) {
  const text = JSON.stringify(value);
  if (typeof text !== 'string' || text.length > 32_000) throw new RangeError('Packaged water reference exceeded the 32 KB report limit.');
  return JSON.parse(text);
}

export async function runOccGFN2(input, { signal, progress = () => {}, includeReference = false } = {}) {
  const { geometry, charge, uhf } = validateGeometryInput(input);
  if (signal?.aborted) throw new DOMException('Run cancelled.', 'AbortError');
  const controller = new AbortController();
  let deadlineExpired = false;
  const forwardAbort = () => controller.abort();
  signal?.addEventListener('abort', forwardAbort, { once: true });
  const deadline = setTimeout(() => { deadlineExpired = true; controller.abort(); }, MAX_RUNTIME_MS);
  const aborted = new Promise((_, reject) => controller.signal.addEventListener('abort', () => {
    reject(new DOMException(deadlineExpired ? 'GFN2 exceeded its 120 second runtime limit.' : 'Run cancelled.', deadlineExpired ? 'TimeoutError' : 'AbortError'));
  }, { once: true }));
  try {
    const [engine, referenceModule] = await Promise.race([Promise.all([
      import('xtb-wasm'),
      includeReference ? import('xtb-wasm/reference') : Promise.resolve(null),
    ]), aborted]);
    if (signal?.aborted) throw new DOMException('Run cancelled.', 'AbortError');
    const referenceFixture = includeReference ? safeReferenceFixture(referenceModule.REFERENCE_FIXTURES.water) : null;
    progress({ stage: 'geometry-optimization', fraction: 0, message: 'Starting GFN2-xTB geometry optimization.' });
    if (typeof engine.relaxGeometry !== 'function') throw new Error('The pinned xtb-wasm package does not expose its reviewed relaxGeometry API.');
    const result = await Promise.race([engine.relaxGeometry({ geometry }, {
      signal: controller.signal,
      onProgress: event => progress({ stage: String(event?.stage ?? 'geometry-optimization'), fraction: Number.isFinite(event?.fraction) ? event.fraction : null, message: String(event?.message ?? '').slice(0, 300) }),
    }), aborted]);
    if (signal?.aborted) throw new DOMException('Run cancelled.', 'AbortError');
  const totalEnergy = result?.energy?.total;
  const dispersionEnergy = result?.energy?.dispersion;
  const cycles = result?.cycles;
  if (![totalEnergy, dispersionEnergy].every(Number.isFinite) || !Number.isInteger(cycles) || cycles < 0 || typeof result.converged !== 'boolean') {
    throw new TypeError('GFN2 returned an incomplete or non-finite energy result.');
  }
  const xyz = makeXyz(geometry.elements, result.coordinates);
    return {
    summary: `GFN2-xTB geometry optimization ${result.converged ? 'converged' : 'did not converge'} after ${cycles} cycles. Energy is evaluated at the returned geometry.`,
    metrics: [
      { label: 'GFN2-xTB total energy', value: totalEnergy, units: 'Eh' },
      { label: 'GFN2-xTB D4 dispersion energy', value: dispersionEnergy, units: 'Eh' },
      { label: 'Optimization cycles', value: cycles, units: 'cycles' },
      { label: 'Converged', value: result.converged ? 1 : 0, units: '1 = yes' },
      { label: 'Atom count', value: geometry.elements.length, units: 'atoms' },
    ],
    structure: { format: 'xyz', data: xyz, label: 'GFN2-xTB optimized geometry', units: 'angstrom' },
    provenance: {
      engine: 'OCC GFN2-xTB WebAssembly via xtb-wasm', version: '2.0.0 (OCC 0.9.6)',
      license: 'GPL-3.0-or-later', source: 'https://github.com/cheminfo/xtb-wasm',
      method: 'GFN2-xTB with self-consistent D4 dispersion', energyUnits: 'Eh', coordinateUnits: 'angstrom',
      charge, uhf,
      scope: 'Gas-phase neutral closed-shell geometry optimization and energy only. The pilot element allowlist is H/C/N/O/F/Si/P/S/Cl/Br/I; accuracy is independently checked on water only. No Hessian, spectra, solvation, or global conformer search.',
    },
      ...(includeReference ? { nativeWaterReference: referenceFixture } : {}),
    };
  } finally {
    clearTimeout(deadline);
    signal?.removeEventListener('abort', forwardAbort);
  }
}
