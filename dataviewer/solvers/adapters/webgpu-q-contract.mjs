const KEYS = ['xyzText', 'charge', 'multiplicity', 'method', 'basis'];
const H2_REFERENCE = Object.freeze({ distanceAngstrom: 0.735, totalEnergyEh: -1.116998996754004, toleranceHartree: 2e-5 });

export function validateWebgpuQH2Input(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== KEYS.length
    || KEYS.some(key => !Object.hasOwn(value, key))) throw new TypeError(`Input must contain exactly: ${KEYS.join(', ')}.`);
  if (value.charge !== 0 || value.multiplicity !== 1 || value.method !== 'RHF' || value.basis !== 'STO-3G') throw new TypeError('Only neutral singlet RHF/STO-3G is supported.');
  if (typeof value.xyzText !== 'string' || value.xyzText.length > 512) throw new TypeError('XYZ text is missing or exceeds the 512-character limit.');
  const lines = value.xyzText.trim().split(/\r?\n/u);
  if (lines.length !== 4 || lines[0].trim() !== '2' || lines[1].length > 120) throw new TypeError('XYZ must contain exactly two atoms and a short comment.');
  const atoms = lines.slice(2).map((line, index) => {
    const match = /^\s*(H)\s+([-+]?\d+(?:\.\d*)?(?:[eE][-+]?\d+)?)\s+([-+]?\d+(?:\.\d*)?(?:[eE][-+]?\d+)?)\s+([-+]?\d+(?:\.\d*)?(?:[eE][-+]?\d+)?)\s*$/u.exec(line);
    if (!match) throw new TypeError(`XYZ atom line ${index + 1} must contain H and three numeric coordinates.`);
    const pos = match.slice(2).map(Number);
    if (!pos.every(number => Number.isFinite(number) && Math.abs(number) <= 4)) throw new TypeError('H2 coordinates must be finite and within ±4 angstrom.');
    return { symbol: 'H', pos };
  });
  const distanceAngstrom = Math.hypot(...atoms[1].pos.map((value, index) => value - atoms[0].pos[index]));
  if (!Number.isFinite(distanceAngstrom) || distanceAngstrom < 0.1 || distanceAngstrom > 4) throw new RangeError('H-H separation must be within 0.1–4 angstrom.');
  return { xyzText: value.xyzText, charge: 0, multiplicity: 1, method: 'RHF', basis: 'STO-3G', distanceAngstrom };
}

export function resultXyz(result) {
  const atoms = result?.coordinatesAngstrom;
  if (!Array.isArray(atoms) || atoms.length !== 2 || !atoms.every(atom => atom?.symbol === 'H' && Array.isArray(atom.pos)
    && atom.pos.length === 3 && atom.pos.every(Number.isFinite))) throw new TypeError('webgpu-q returned invalid supplied H2 coordinates.');
  return `2\nH2 neutral singlet supplied geometry; not optimized\n${atoms.map(atom => `H ${atom.pos.map(value => value.toFixed(8)).join(' ')}`).join('\n')}`;
}

export function webgpuQWorkerRequest(request) {
  return { xyzText: request.xyzText, charge: request.charge, multiplicity: request.multiplicity, method: request.method, basis: request.basis };
}

export function h2ReferenceForGeometry(distanceAngstrom) {
  return Number.isFinite(distanceAngstrom) && Math.abs(distanceAngstrom - H2_REFERENCE.distanceAngstrom) <= 1e-8
    ? H2_REFERENCE : null;
}
