import { sdfCidCheck } from './pubchem-identity.ts';

const elementSymbol = new Map([[1, 'H'], [6, 'C'], [7, 'N'], [8, 'O'], [9, 'F']]);
function requireValue(value, message) { if (!value) throw new Error(message); }
export function hillFormula(atoms) {
  const counts = new Map();
  for (const atomicNumber of atoms) {
    const symbol = elementSymbol.get(atomicNumber);
    requireValue(symbol, 'Unsupported element in bounded cohort');
    counts.set(symbol, (counts.get(symbol) ?? 0) + 1);
  }
  const keys = [...counts.keys()].sort((left, right) => {
    if (counts.has('C')) {
      const order = value => value === 'C' ? 0 : value === 'H' ? 1 : 2;
      return order(left) - order(right) || left.localeCompare(right);
    }
    return left.localeCompare(right);
  });
  return keys.map(symbol => symbol + (counts.get(symbol) === 1 ? '' : counts.get(symbol))).join('');
}

// Bounded first-party reader for the retained control cohort. Do not
// approximate unsupported atom, bond or property encodings.
const chargeCodes = new Map([[0, 0], [1, 3], [2, 2], [3, 1], [5, -1], [6, -2], [7, -3]]);

function integer(text, min, max, code) {
  const token = text.trim();
  if (!/^-?\d+$/.test(token)) throw new Error(code);
  const value = Number(token);
  if (!Number.isSafeInteger(value) || value < min || value > max) throw new Error(code);
  return value;
}

function coordinate(field) {
  if (!/^ *[+-]?(?:\d+(?:\.\d*)?|\.\d+) *$/.test(field) || Math.abs(Number(field)) > 1_000_000)
    throw new Error('PUBCHEM_SDF_COORDINATES_INVALID');
  return Number(field);
}

function atomLine(line) {
  const symbol = line.slice(31, 34).trim();
  const atomicNumber = [...elementSymbol].find(([, name]) => name === symbol)?.[0];
  if (!atomicNumber || line[30] !== ' ') throw new Error('PUBCHEM_SDF_ATOM_LABEL_UNSUPPORTED');
  const massDifference = integer(line.slice(34, 36), -3, 4, 'PUBCHEM_SDF_ISOTOPE_UNSUPPORTED');
  const code = integer(line.slice(36, 39), 0, 7, 'PUBCHEM_SDF_ATOM_LABEL_UNSUPPORTED');
  if (!chargeCodes.has(code)) throw new Error('PUBCHEM_SDF_ATOM_LABEL_UNSUPPORTED');
  // Atom parity is not an absolute R/S label. Keep unresolved stereochemistry
  // out of the proposal path until an independent assignment is available.
  const parity = integer(line.slice(39, 42), 0, 3, 'PUBCHEM_SDF_STEREO_UNSUPPORTED');
  if (parity !== 0) throw new Error('PUBCHEM_SDF_STEREO_UNSUPPORTED');
  return { atomicNumber, massDifference, formalCharge: chargeCodes.get(code), stereo: 'unspecified' };
}

function properties(lines, atomCount) {
  const charges = new Map(), isotopes = new Map();
  const invalid = 'PUBCHEM_SDF_ATOM_PROPERTY_INVALID';
  for (const line of lines) {
    const match = /^M  (CHG|ISO)\s+(.+)$/.exec(line);
    if (!match) throw new Error('PUBCHEM_SDF_PROPERTY_UNSUPPORTED');
    const fields = match[2].trim().split(/\s+/);
    const count = integer(fields.shift(), 1, 8, invalid);
    if (fields.length !== count * 2) throw new Error(invalid);
    const target = match[1] === 'CHG' ? charges : isotopes;
    for (let index = 0; index < fields.length; index += 2) {
      const atomIndex = integer(fields[index], 1, atomCount, invalid) - 1;
      if (target.has(atomIndex)) throw new Error(invalid);
      const value = fields[index + 1];
      target.set(atomIndex, target === charges ? integer(value, -16, 16, invalid) : integer(value, 1, 400, invalid));
    }
  }
  return { charges, isotopes };
}

function bondLine(line, atomCount, used) {
  const invalid = 'PUBCHEM_SDF_BOND_INVALID';
  const a = integer(line.slice(0, 3), 1, atomCount, invalid) - 1;
  const b = integer(line.slice(3, 6), 1, atomCount, invalid) - 1;
  const order = integer(line.slice(6, 9), 1, 4, invalid);
  const code = integer(line.slice(9, 12), 0, 6, invalid);
  const edge = Math.min(a,b) + ':' + Math.max(a,b);
  if (a === b || used.has(edge) || ![0, 1, 4, 6].includes(code)) throw new Error(invalid);
  // The endpoint schema stores a sorted edge, so it cannot preserve a wedge
  // originating at the larger index. Never silently swap its anchor.
  if (code !== 0 && (order !== 1 || a > b)) throw new Error('PUBCHEM_SDF_STEREO_UNSUPPORTED');
  used.add(edge);
  return { a: Math.min(a,b), b: Math.max(a,b), order,
    stereo: code === 0 ? 'none' : code === 1 ? 'up' : code === 6 ? 'down' : 'either' };
}

export function parseV2000(data, cid) {
  if (typeof data !== 'string' || data.length > 65536 || typeof cid !== 'string' || !/^[1-9]\d{0,9}$/.test(cid) ||
      sdfCidCheck(data, cid) !== 'matched') throw new Error('PUBCHEM_SDF_IDENTITY_OR_SIZE_FAILED');
  const lines = data.replaceAll('\r\n', '\n').trimEnd().split('\n');
  if (data.includes('\0') || lines.some(line => line.includes('\r')) || lines.at(-1) !== '$$$$' ||
      !/V2000\s*$/.test(lines[3] ?? '')) throw new Error('PUBCHEM_SDF_VERSION_UNSUPPORTED');
  const atomCount = integer(lines[3].slice(0, 3), 1, 128, 'PUBCHEM_SDF_COUNTS_INVALID');
  const bondCount = integer(lines[3].slice(3, 6), 0, 999, 'PUBCHEM_SDF_COUNTS_INVALID');
  const start = 4 + atomCount + bondCount;
  if (lines.slice(0, start).some(line => line.includes('<PUBCHEM_COMPOUND_CID>')))
    throw new Error('PUBCHEM_SDF_METADATA_INVALID');
  const end = lines.findIndex(line => /^M  END *$/.test(line));
  if (end < start || lines.slice(end + 1).some(line => /^M  /.test(line)) ||
      !lines.slice(end + 1).some(line => /^>.*<PUBCHEM_COMPOUND_CID>/.test(line)))
    throw new Error('PUBCHEM_SDF_COUNTS_INVALID');
  const block = lines.slice(4, 4 + atomCount);
  const coordinates = block.map(line => [coordinate(line.slice(0,10)),coordinate(line.slice(10,20)),coordinate(line.slice(20,30))]);
  const { charges, isotopes } = properties(lines.slice(start, end), atomCount);
  const atoms = block.map((line, index) => {
    const atom = atomLine(line);
    if (atom.massDifference && !isotopes.has(index)) throw new Error('PUBCHEM_SDF_ISOTOPE_UNSUPPORTED');
    if (charges.size && atom.formalCharge && charges.get(index) !== atom.formalCharge)
      throw new Error('PUBCHEM_SDF_CHARGE_CONFLICT');
    return { atomicNumber: atom.atomicNumber, isotopeMassNumber: isotopes.get(index) ?? null,
      formalCharge: charges.get(index) ?? atom.formalCharge, stereo: atom.stereo };
  });
  const used = new Set();
  const bonds = lines.slice(4 + atomCount, start).map(line => bondLine(line, atomCount, used));
  const atomNumbers = atoms.map(atom => atom.atomicNumber);
  return { atoms, atomNumbers, bonds, coordinates, formula: hillFormula(atomNumbers), atomCount, bondCount };
}
