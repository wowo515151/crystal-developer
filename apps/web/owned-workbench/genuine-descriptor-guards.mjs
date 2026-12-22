// Fixed labels only. Never return provider text or exception text.
export const descriptorGuardCodes = Object.freeze([
  'ACCEPTED','INPUT_OBJECT','INPUT_FIELDS','INPUT_VALUE','BYTE_LIMIT','CONTROL','PRINTABLE_LINES',
  'HEADER_LENGTH','HEADER_3D','COUNTS_LENGTH','COUNTS_VERSION','COUNTS_RESERVED','COUNTS_PROPERTY',
  'INTEGER_FIELD','COUNT_RANGE','RECORD_END','ATOM_LENGTH','ATOM_SEPARATOR','ATOM_MASS',
  'ATOM_PROPERTIES','COORDINATE_FORMAT','COORDINATE_RANGE','ELEMENT','BOND_LENGTH','BOND_PROPERTIES',
  'BOND_INDICES','BOND_ORDER_STEREO','DUPLICATE_BOND','UNCLASSIFIED'
]);
export function descriptorGuard(error, molBlock) {
  const message = typeof error?.message === 'string' ? error.message : '';
  const lines = typeof molBlock === 'string' ? molBlock.split(/\r?\n/u) : [];
  if (/^Input must be one JSON object\.$|^Input must be a plain JSON object\.$/u.test(message)) return 'INPUT_OBJECT';
  if (/^Input must contain exactly one field:/u.test(message)) return 'INPUT_FIELDS';
  if (/^molBlock must be an own JSON string value\.$/u.test(message)) return 'INPUT_VALUE';
  if (/^MOL block must be 1–12000 UTF-8 bytes\.$/u.test(message)) return 'BYTE_LIMIT';
  if (message === 'MOL block contains a forbidden control character or bare carriage return.') return 'CONTROL';
  if (message === 'MOL block must contain bounded printable ASCII V2000 records.') return 'PRINTABLE_LINES';
  if (message === 'MOL block must have three bounded headers and an explicit 3D marker.')
    return lines.slice(0,3).some(line => line.length > 80) ? 'HEADER_LENGTH' : 'HEADER_3D';
  if (message === 'MOL block requires one reduced fixed-width V2000 counts line without extra property lists.') {
    const counts = lines[3] ?? '';
    if (counts.length !== 39) return 'COUNTS_LENGTH';
    if (counts.slice(33) !== ' V2000') return 'COUNTS_VERSION';
    if ([6,9,12,15,18,21,24,27].some(start => Number(counts.slice(start,start+3).trim()) !== 0)) return 'COUNTS_RESERVED';
    return 'COUNTS_PROPERTY';
  }
  if (/ width-three decimal integer field\.$/u.test(message)) return 'INTEGER_FIELD';
  if (/^V2000 (atom|bond) count must be /u.test(message)) return 'COUNT_RANGE';
  if (message === 'MOL block must contain exactly the declared atom/bond records and one M  END with no trailing data.') return 'RECORD_END';
  const atom = /^V2000 atom ([0-9]+) must use the reduced fixed-width atom record\.$/u.exec(message);
  if (atom) {
    const line = lines[3 + Number(atom[1])] ?? '';
    return line.length !== 69 ? 'ATOM_LENGTH' : line[30] !== ' ' ? 'ATOM_SEPARATOR' : 'ATOM_MASS';
  }
  if (/^V2000 atom [0-9]+ has unsupported charge, isotope, radical, stereo, or atom properties\.$/u.test(message)) return 'ATOM_PROPERTIES';
  if (/^Atom [0-9]+ [XYZ] must be a width-ten V2000 F10\.4 coordinate\.$/u.test(message)) return 'COORDINATE_FORMAT';
  if (/^Atom [0-9]+ [XYZ] must be finite and within ±25 Å\.$/u.test(message)) return 'COORDINATE_RANGE';
  if (/^V2000 atom [0-9]+ has an unsupported or malformed fixed-width element field\.$/u.test(message)) return 'ELEMENT';
  if (/^V2000 bond [0-9]+ must contain four or seven width-three fields\.$/u.test(message)) return 'BOND_LENGTH';
  if (/^V2000 bond [0-9]+ has unsupported topology or reaction properties\.$/u.test(message)) return 'BOND_PROPERTIES';
  if (/^V2000 bond [0-9]+ has invalid atom indices\.$/u.test(message)) return 'BOND_INDICES';
  if (/^V2000 bond [0-9]+ has unsupported order or stereo\.$/u.test(message)) return 'BOND_ORDER_STEREO';
  if (message === 'MOL block contains a duplicate bond.') return 'DUPLICATE_BOND';
  return 'UNCLASSIFIED';
}
