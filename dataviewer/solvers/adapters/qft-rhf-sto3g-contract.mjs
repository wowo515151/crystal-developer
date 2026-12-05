const MAX_XYZ_CHARS = 2048;
const MAX_ATOMS = 8;
const ELEMENTS = Object.freeze({ H: 1, C: 6, N: 7, O: 8 });

export function normalizeQftRHFInput(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new TypeError('QFT input must be one JSON object.');
  const allowed = new Set(['xyzText', 'charge', 'multiplicity', 'basis']);
  const keys = Object.keys(value);
  if (keys.length !== allowed.size || keys.some(key => !allowed.has(key))) throw new TypeError('QFT input must contain only xyzText, charge, multiplicity, and basis.');
  if (value.charge !== 0) throw new RangeError('This adapter accepts neutral molecules only (charge 0).');
  if (value.multiplicity !== 1) throw new RangeError('This adapter accepts singlet molecules only (multiplicity 1).');
  if (value.basis !== 'STO-3G') throw new RangeError('This adapter supports the STO-3G basis only.');
  if (typeof value.xyzText !== 'string' || value.xyzText.length > MAX_XYZ_CHARS) throw new TypeError('xyzText must be a bounded XYZ string.');
  const lines = value.xyzText.replace(/\r\n?/gu, '\n').trim().split('\n');
  const atomCount = Number(lines[0]?.trim());
  if (!Number.isSafeInteger(atomCount) || atomCount < 1 || atomCount > MAX_ATOMS || lines.length !== atomCount + 2) {
    throw new RangeError(`XYZ must describe between 1 and ${MAX_ATOMS} atoms with exactly two header lines.`);
  }
  const comment = lines[1].trim();
  if (comment.length > 120 || /[\0\r]/u.test(lines[1])) throw new TypeError('XYZ comment must fit 120 characters.');
  let electronCount = 0;
  const atoms = lines.slice(2).map((line, index) => {
    const columns = line.trim().split(/\s+/u);
    if (columns.length !== 4) throw new TypeError(`XYZ atom ${index + 1} must have an element and three coordinates.`);
    const element = columns[0];
    const atomicNumber = ELEMENTS[element];
    if (!atomicNumber) throw new RangeError(`Element ${element} is outside the supported H/C/N/O scope.`);
    const position = columns.slice(1).map(Number);
    if (!position.every(Number.isFinite) || position.some(coordinate => Math.abs(coordinate) > 10)) {
      throw new RangeError(`XYZ atom ${index + 1} coordinates must be finite and within ±10 Å.`);
    }
    electronCount += atomicNumber;
    return { element, position };
  });
  if (electronCount % 2 !== 0) throw new RangeError('Neutral singlet RHF requires an even electron count for this adapter.');
  for (let left = 0; left < atoms.length; left++) {
    for (let right = left + 1; right < atoms.length; right++) {
      const distance = Math.hypot(...atoms[left].position.map((value, axis) => value - atoms[right].position[axis]));
      if (!Number.isFinite(distance) || distance < 0.4 || distance > 8) throw new RangeError('Every pair of atoms must be separated by 0.4–8 Å.');
    }
  }
  const normalizedXYZ = [String(atomCount), comment || 'QFT RHF/STO-3G supplied single-point geometry',
    ...atoms.map(atom => `${atom.element} ${atom.position.map(value => value.toFixed(6)).join(' ')}`)].join('\n');
  return { xyzText: normalizedXYZ, charge: 0, multiplicity: 1, basis: 'STO-3G', atomCount, electronCount };
}

export const QFT_RHF_STO3G_REFERENCE = Object.freeze({
  input: Object.freeze({
    xyzText: '2\nH2 at 0.735 angstrom\nH 0.000000 0.000000 0.000000\nH 0.735000 0.000000 0.000000',
    charge: 0, multiplicity: 1, basis: 'STO-3G',
  }),
  totalEnergyHartree: -1.116998996754004,
  toleranceHartree: 2e-5,
});
