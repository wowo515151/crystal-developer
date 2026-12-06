export const MAX_XYZ_CHARS = 512;

function finiteNumber(value, label) {
  if (typeof value !== 'number' || !Number.isFinite(value) || Math.abs(value) > 4) {
    throw new TypeError(`${label} must be a finite coordinate in [-4, 4] angstrom`);
  }
  return value;
}

export function parseRequest(request) {
  if (!request || typeof request !== 'object' || Array.isArray(request)) throw new TypeError('request must be an object');
  const allowed = new Set(['xyzText', 'charge', 'multiplicity', 'method', 'basis']);
  if (Object.keys(request).some(key => !allowed.has(key))) throw new TypeError('request contains an unsupported field');
  if (request.charge !== 0 || request.multiplicity !== 1 || request.method !== 'RHF' || request.basis !== 'STO-3G') {
    throw new TypeError('trial accepts only neutral singlet RHF/STO-3G');
  }
  if (typeof request.xyzText !== 'string' || request.xyzText.length > MAX_XYZ_CHARS) throw new TypeError('xyzText is missing or exceeds the input bound');
  const lines = request.xyzText.trim().split(/\r?\n/u);
  if (lines.length !== 4 || lines[0].trim() !== '2' || lines[1].length > 120) throw new TypeError('XYZ must contain exactly two atoms and a short comment');
  const atoms = lines.slice(2).map((line, index) => {
    const match = /^\s*(H)\s+([-+]?\d+(?:\.\d*)?(?:[eE][-+]?\d+)?)\s+([-+]?\d+(?:\.\d*)?(?:[eE][-+]?\d+)?)\s+([-+]?\d+(?:\.\d*)?(?:[eE][-+]?\d+)?)\s*$/u.exec(line);
    if (!match) throw new TypeError(`XYZ atom line ${index + 1} must contain H and three decimal coordinates`);
    return { symbol: 'H', pos: [finiteNumber(Number(match[2]), 'x'), finiteNumber(Number(match[3]), 'y'), finiteNumber(Number(match[4]), 'z')] };
  });
  const dx = atoms[1].pos[0] - atoms[0].pos[0];
  const dy = atoms[1].pos[1] - atoms[0].pos[1];
  const dz = atoms[1].pos[2] - atoms[0].pos[2];
  const distanceAngstrom = Math.hypot(dx, dy, dz);
  if (!Number.isFinite(distanceAngstrom) || distanceAngstrom < 0.1 || distanceAngstrom > 4) throw new TypeError('H-H separation must be within [0.1, 4] angstrom');
  return { atoms, distanceAngstrom, xyzText: request.xyzText, charge: 0, multiplicity: 1, method: 'RHF', basis: 'STO-3G' };
}

export function requestAtDistance(distanceAngstrom) {
  if (!Number.isFinite(distanceAngstrom) || distanceAngstrom < 0.1 || distanceAngstrom > 4) throw new RangeError('distance outside trial bounds');
  const d = distanceAngstrom.toFixed(6);
  const half = (distanceAngstrom / 2).toFixed(6);
  return {
    xyzText: `2\nH2 at ${distanceAngstrom.toFixed(3)} angstrom\nH -${half} 0.000000 0.000000\nH ${half} 0.000000 0.000000`,
    charge: 0,
    multiplicity: 1,
    method: 'RHF',
    basis: 'STO-3G'
  };
}
