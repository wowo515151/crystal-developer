const MAX_ATOMS = 30;
const MAX_COORDINATE = 100;
const ALLOWED_ELEMENTS = new Set(['H', 'He', 'Li', 'Be', 'B', 'C', 'N', 'O', 'F', 'Ne', 'Na', 'Mg', 'Al', 'Si', 'P', 'S', 'Cl', 'Ar', 'K', 'Ca', 'Br', 'I']);

export function validateGeometryInput(input) {
  const geometry = input?.geometry;
  if (!geometry || typeof geometry !== 'object' || Array.isArray(geometry)) throw new TypeError('Input must include a geometry object.');
  const { elements, coordinates } = geometry;
  if (!Array.isArray(elements) || elements.length < 1 || elements.length > MAX_ATOMS) {
    throw new RangeError(`Geometry must contain between 1 and ${MAX_ATOMS} atoms.`);
  }
  if (!elements.every(element => typeof element === 'string' && ALLOWED_ELEMENTS.has(element))) {
    throw new TypeError('Geometry contains an unsupported or invalid element symbol.');
  }
  if (!Array.isArray(coordinates) || coordinates.length !== 3 * elements.length || !coordinates.every(Number.isFinite)) {
    throw new TypeError('Coordinates must be a finite, flat numeric array with three values per atom.');
  }
  if (coordinates.some(value => Math.abs(value) > MAX_COORDINATE)) throw new RangeError(`Coordinates must lie within ±${MAX_COORDINATE} angstrom.`);
  const charge = input.charge ?? 0;
  if (charge !== 0) throw new RangeError('This first browser pilot accepts neutral geometries only.');
  return { geometry: { elements: [...elements], coordinates: new Float64Array(coordinates) }, charge };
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

export async function runOccGFN2(input, { signal, progress = () => {} } = {}) {
  const { geometry, charge } = validateGeometryInput(input);
  if (signal?.aborted) throw new DOMException('Run cancelled.', 'AbortError');
  const [{ relaxGeometry }, referenceModule] = await Promise.all([
    import('xtb-wasm'),
    import('xtb-wasm/reference'),
  ]);
  const referenceFixture = safeReferenceFixture(referenceModule.REFERENCE_FIXTURES.water);
  progress({ stage: 'geometry-optimization', fraction: 0, message: 'Starting GFN2-xTB geometry optimization.' });
  const result = await relaxGeometry({ geometry }, {
    signal,
    onProgress: event => progress({ stage: String(event?.stage ?? 'geometry-optimization'), fraction: Number.isFinite(event?.fraction) ? event.fraction : null, message: String(event?.message ?? '').slice(0, 300) }),
  });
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
      scope: 'Gas-phase geometry optimization and energy only; no Hessian, spectra, solvation, or global conformer search.',
    },
    nativeWaterReference: referenceFixture,
  };
}
