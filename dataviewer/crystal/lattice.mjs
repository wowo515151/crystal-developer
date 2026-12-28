const MAX_INPUT_BYTES = 2 * 1024 * 1024;
const MAX_SITES = 25_000;
const MAX_REPEAT = 8;
const DET_EPSILON = 1e-10;
const POSITION_TOLERANCE = 1e-7;
const ELEMENTS = new Set('H He Li Be B C N O F Ne Na Mg Al Si P S Cl Ar K Ca Sc Ti V Cr Mn Fe Co Ni Cu Zn Ga Ge As Se Br Kr Rb Sr Y Zr Nb Mo Tc Ru Rh Pd Ag Cd In Sn Sb Te I Xe Cs Ba La Ce Pr Nd Pm Sm Eu Gd Tb Dy Ho Er Tm Yb Lu Hf Ta W Re Os Ir Pt Au Hg Tl Pb Bi Po At Rn Fr Ra Ac Th Pa U Np Pu Am Cm Bk Cf Es Fm Md No Lr Rf Db Sg Bh Hs Mt Ds Rg Cn Nh Fl Mc Lv Ts Og'.split(' '));

const finiteVector = (value, length) => Array.isArray(value) && value.length === length && value.every(Number.isFinite);
const dot = (a, b) => a.reduce((sum, value, index) => sum + value * b[index], 0);
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const mod1 = value => ((value % 1) + 1) % 1;

function determinant(vectors) {
  return dot(vectors[0], cross(vectors[1], vectors[2]));
}

function roundoffZero(value) { return Math.abs(value) < 1e-12 ? 0 : value; }

export function validateCell(vectors) {
  if (!Array.isArray(vectors) || vectors.length !== 3 || !vectors.every(row => finiteVector(row, 3))) {
    throw new Error('A periodic cell requires three finite 3D lattice vectors in angstroms.');
  }
  const volume = Math.abs(determinant(vectors));
  if (!Number.isFinite(volume) || volume <= DET_EPSILON) throw new Error('The lattice vectors do not define a finite, nonzero-volume cell.');
  const lengths = vectors.map(vector => Math.hypot(...vector));
  const angle = (first, second) => Math.acos(Math.max(-1, Math.min(1, dot(first, second) / (Math.hypot(...first) * Math.hypot(...second))))) * 180 / Math.PI;
  const angles = [angle(vectors[1], vectors[2]), angle(vectors[0], vectors[2]), angle(vectors[0], vectors[1])];
  return { vectors: vectors.map(row => [...row]), lengths, angles, volume };
}

export function cellFromParameters({ a, b, c, alpha, beta, gamma }) {
  const lengths = [a, b, c].map(Number);
  const angles = [alpha, beta, gamma].map(Number);
  if (lengths.some(value => !Number.isFinite(value) || value <= 0)) throw new Error('Cell lengths a, b, and c must be finite positive angstrom values.');
  if (angles.some(value => !Number.isFinite(value) || value <= 0 || value >= 180)) throw new Error('Cell angles alpha, beta, and gamma must be between 0 and 180 degrees.');
  const radians = angles.map(value => value * Math.PI / 180);
  const [ca, cb, cg] = radians.map(Math.cos);
  const sg = Math.sin(radians[2]);
  if (Math.abs(sg) < 1e-12) throw new Error('The cell angle gamma makes the lattice degenerate.');
  const vectors = [
    [lengths[0], 0, 0],
    [lengths[1] * cg, lengths[1] * sg, 0],
    [lengths[2] * cb, lengths[2] * (ca - cb * cg) / sg, 0],
  ];
  const z2 = lengths[2] ** 2 - vectors[2][0] ** 2 - vectors[2][1] ** 2;
  if (z2 <= 0) throw new Error('The cell lengths and angles do not define a nondegenerate lattice.');
  vectors[2][2] = Math.sqrt(z2);
  vectors[1][2] = 0;
  return validateCell(vectors);
}

export function fractionalToCartesian(cell, fractional) {
  const vectors = Array.isArray(cell) ? cell : cell?.vectors;
  if (!finiteVector(fractional, 3)) throw new Error('Fractional coordinates must contain three finite numbers.');
  const valid = validateCell(vectors);
  return [0, 1, 2].map(axis => fractional[0] * valid.vectors[0][axis] + fractional[1] * valid.vectors[1][axis] + fractional[2] * valid.vectors[2][axis]);
}

export function cartesianToFractional(cell, cartesian) {
  const vectors = Array.isArray(cell) ? cell : cell?.vectors;
  if (!finiteVector(cartesian, 3)) throw new Error('Cartesian coordinates must contain three finite numbers.');
  const valid = validateCell(vectors);
  const [a, b, c] = valid.vectors;
  const determinantValue = determinant(valid.vectors);
  return [dot(cartesian, cross(b, c)), dot(cartesian, cross(c, a)), dot(cartesian, cross(a, b))].map(value => value / determinantValue);
}

export function wrapFractional(fractional) {
  if (!finiteVector(fractional, 3)) throw new Error('Fractional coordinates must contain three finite numbers.');
  return fractional.map(value => { const wrapped = mod1(value); return wrapped > 1 - 1e-12 ? 0 : wrapped; });
}

function numericToken(value, label) {
  const match = String(value).trim().match(/^([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?)(?:\(\d+\))?$/u);
  const number = match ? Number(match[1]) : NaN;
  if (!Number.isFinite(number)) throw new Error(`Invalid ${label}: ${value}`);
  return number;
}

function tokenizeCIF(source) {
  if (typeof source !== 'string') throw new Error('CIF input must be text.');
  if (new TextEncoder().encode(source).byteLength > MAX_INPUT_BYTES) throw new Error(`CIF input exceeds the ${MAX_INPUT_BYTES} byte limit.`);
  const lines = source.replace(/\r\n?/gu, '\n').split('\n');
  const tokens = [];
  let multiline = false;
  for (const line of lines) {
    if (line.startsWith(';')) {
      if (!multiline) tokens.push('[CIF multiline metadata]');
      multiline = !multiline;
      continue;
    }
    if (multiline) continue;
    let i = 0;
    while (i < line.length) {
      while (i < line.length && /\s/u.test(line[i])) i++;
      if (i >= line.length || line[i] === '#') break;
      const quote = line[i] === '"' || line[i] === "'" ? line[i++] : null;
      if (quote) {
        let token = '';
        while (i < line.length && line[i] !== quote) token += line[i++];
        if (i >= line.length) throw new Error('Unterminated quoted token in CIF input.');
        i++;
        tokens.push(token);
      } else {
        const start = i;
        while (i < line.length && !/\s/u.test(line[i]) && line[i] !== '#') i++;
        tokens.push(line.slice(start, i));
        if (line[i] === '#') break;
      }
    }
  }
  if (multiline) throw new Error('Unterminated CIF semicolon text field.');
  return tokens;
}

function normalizeTag(value) {
  return value.toLowerCase().replace(/^_atom_site_/u, '_atom_site.')
    .replace(/^_cell\./u, '_cell_')
    .replace(/^_space_group_symop_/u, '_space_group_symop.').replace(/^_symmetry_equiv_/u, '_symmetry_equiv.');
}

function cifDocument(tokens) {
  const scalar = new Map();
  const scalarCounts = new Map();
  const loops = [];
  const scopedScalar = new Map();
  const scopedScalarCounts = new Map();
  const scopedLoops = [];
  let index = 0;
  let dataBlocks = 0;
  let insideDataBlock = false;
  while (index < tokens.length) {
    const token = tokens[index];
    if (/^data_/iu.test(token)) {
      if (++dataBlocks > 1) throw new Error('CIF has multiple data blocks; select one structure block before importing.');
      insideDataBlock = true;
      index++;
    } else if (/^loop_$/iu.test(token)) {
      index++;
      const headers = [];
      while (index < tokens.length && /^_[^\s]+$/u.test(tokens[index])) headers.push(normalizeTag(tokens[index++]));
      if (!headers.length) throw new Error('CIF loop has no data headers.');
      const values = [];
      while (index < tokens.length && !/^loop_$/iu.test(tokens[index]) && !/^data_/iu.test(tokens[index]) && !/^stop_$/iu.test(tokens[index]) && !/^_[^\s]+$/u.test(tokens[index])) values.push(tokens[index++]);
      if (values.length % headers.length !== 0) throw new Error('CIF loop row has an incomplete set of values.');
      const rows = [];
      for (let offset = 0; offset < values.length; offset += headers.length) rows.push(values.slice(offset, offset + headers.length));
      loops.push({ headers, rows });
      if (insideDataBlock) scopedLoops.push({ headers, rows });
      if (/^stop_$/iu.test(tokens[index] || '')) index++;
    } else if (/^_[^\s]+$/u.test(token)) {
      if (index + 1 >= tokens.length) throw new Error(`CIF tag ${token} has no value.`);
      const name = normalizeTag(token);
      scalarCounts.set(name, (scalarCounts.get(name) ?? 0) + 1);
      scalar.set(name, tokens[index + 1]);
      if (insideDataBlock) {
        scopedScalarCounts.set(name, (scopedScalarCounts.get(name) ?? 0) + 1);
        scopedScalar.set(name, tokens[index + 1]);
      }
      index += 2;
    } else index++;
  }
  return { scalar, scalarCounts, loops, scopedScalar, scopedScalarCounts, scopedLoops, dataBlocks };
}

/** Read only uniquely bound scalar values from the same CIF tokenization used by parseCIF. */
export function inspectCifScalars(source, names) {
  if (!Array.isArray(names) || names.some(name => typeof name !== 'string' || !/^_[A-Za-z0-9_.-]+$/u.test(name))) {
    throw new TypeError('CIF scalar names must be a list of tag names.');
  }
  const { scopedScalar, scopedScalarCounts, scopedLoops, dataBlocks } = cifDocument(tokenizeCIF(source));
  return names.map(name => {
    const tag = normalizeTag(name), count = dataBlocks ? scopedScalarCounts.get(tag) ?? 0 : 0;
    const loopCount = dataBlocks ? scopedLoops.reduce((sum, loop) => sum + loop.headers.filter(header => header === tag).length, 0) : 0;
    const value = dataBlocks ? scopedScalar.get(tag) ?? null : null;
    const status = count > 1 || (count > 0 && loopCount > 0) ? 'duplicate'
      : loopCount > 0 ? 'looped' : count === 0 ? 'absent'
        : value === '[CIF multiline metadata]' ? 'multiline' : value === '?' || value === '.' ? 'unknown' : 'unique';
    return { tag, status, occurrenceCount: count + loopCount, value: status === 'unique' ? value : null };
  });
}

function requiredScalar(scalar, name) {
  const value = scalar.get(name);
  if (value == null || value === '?' || value === '.') throw new Error(`CIF is missing required crystallographic value ${name}.`);
  return numericToken(value, name);
}

function parseSymmetryExpression(expression) {
  const source = String(expression).replace(/\s+/gu, '').toLowerCase();
  const terms = source.match(/[+-]?[^+-]+/gu);
  if (!terms?.length || terms.join('') !== source) throw new Error(`Unsupported CIF symmetry expression: ${expression}`);
  const coefficients = [0, 0, 0];
  let offset = 0;
  for (const term of terms) {
    const sign = term[0] === '-' ? -1 : 1;
    const body = term[0] === '+' || term[0] === '-' ? term.slice(1) : term;
    const variable = body.match(/^([xyz])$/u);
    if (variable) { coefficients['xyz'.indexOf(variable[1])] += sign; continue; }
    const fraction = body.match(/^(\d+)(?:\/(\d+))?$/u);
    if (!fraction) throw new Error(`Unsupported CIF symmetry expression: ${expression}`);
    const denominator = fraction[2] ? Number(fraction[2]) : 1;
    if (!denominator) throw new Error(`Unsupported CIF symmetry fraction: ${expression}`);
    offset += sign * Number(fraction[1]) / denominator;
  }
  if (coefficients.some(value => ![-1, 0, 1].includes(value)) || !coefficients.some(Boolean)) {
    throw new Error(`Unsupported CIF symmetry rotation coefficients: ${expression}`);
  }
  return { coefficients, offset };
}

function parseSymmetryOperation(operation) {
  const parts = String(operation).split(',');
  if (parts.length !== 3) throw new Error(`Unsupported CIF symmetry operation: ${operation}`);
  const result = parts.map(parseSymmetryExpression);
  if (Math.abs(determinant(result.map(axis => axis.coefficients))) !== 1) throw new Error('CIF symmetry rotation must be invertible with determinant +1 or -1.');
  return result;
}

function validateSymmetryMetric(operation, cell) {
  const rotation = operation.map(axis => axis.coefficients);
  const transformed = [0, 1, 2].map(column => [0, 1, 2].map(axis => rotation.reduce((sum, row, i) => sum + row[column] * cell.vectors[i][axis], 0)));
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
    const expected = dot(cell.vectors[i], cell.vectors[j]);
    if (Math.abs(dot(transformed[i], transformed[j]) - expected) > 1e-3 * Math.max(1, cell.lengths[i] * cell.lengths[j])) throw new Error('CIF symmetry rotation does not preserve the supplied cell metric.');
  }
}

function applySymmetry(operation, fractional) {
  return wrapFractional(operation.map(({ coefficients, offset }) => coefficients.reduce((sum, coefficient, axis) => sum + coefficient * fractional[axis], offset)));
}

function elementSymbol(value) {
  const match = String(value || '').match(/^([A-Z][a-z]?)(?:\d+[+-]?|[+-])?$/u);
  if (!match || !ELEMENTS.has(match[1])) throw new Error(`Unsupported or missing atom element symbol: ${value || '(empty)'}`);
  return match[1];
}

function dimensionFlags(value) {
  if (!Array.isArray(value) || value.length !== 3 || ![0, 1, 2].every(axis => value[axis] === 0 || value[axis] === 1)) {
    throw new Error('Periodicity must be three explicit lattice-axis flags, each 0 or 1.');
  }
  return value;
}

function wrapAlongDimensions(fractional, dimensions) {
  if (!finiteVector(fractional, 3)) throw new Error('Fractional coordinates must contain three finite numbers.');
  const wrapped = wrapFractional(fractional);
  return fractional.map((value, axis) => dimensions[axis] ? wrapped[axis] : value);
}

function uniqueSites(sites, dimensions = [1, 1, 1]) {
  const output = [];
  const binsPerAxis = Math.round(1 / POSITION_TOLERANCE);
  const buckets = new Map();
  for (const site of sites) {
    elementSymbol(site.element);
    if (site.occupancy != null && (!Number.isFinite(site.occupancy) || Math.abs(site.occupancy - 1) > 1e-6)) throw new Error('Periodic expansion requires fully occupied source sites.');
    const fractional = wrapAlongDimensions(site.fractional, dimensions);
    // Nonperiodic coordinates cannot be reduced modulo a cell. Keep bin indices
    // safely integral so neighboring bins remain distinct for untrusted input.
    if (fractional.some((value, axis) => !dimensions[axis] && Math.abs(value) * binsPerAxis > Number.MAX_SAFE_INTEGER - 2)) {
      throw new Error('Nonperiodic coordinates exceed the supported safe geometry range.');
    }
    const bin = fractional.map((value, axis) => dimensions[axis] ? Math.floor(value * binsPerAxis) % binsPerAxis : Math.floor(value * binsPerAxis));
    let existing = false;
    for (let dx = -1; dx <= 1 && !existing; dx++) for (let dy = -1; dy <= 1 && !existing; dy++) for (let dz = -1; dz <= 1 && !existing; dz++) {
      const neighbor = [dx, dy, dz].map((offset, axis) => dimensions[axis] ? (bin[axis] + offset + binsPerAxis) % binsPerAxis : bin[axis] + offset);
      const key = `${site.element}:${neighbor.join(',')}`;
      const candidates = buckets.get(key) || [];
      existing = candidates.some(other => fractional.every((value, axis) => {
        const delta = Math.abs(value - other.fractional[axis]);
        return (dimensions[axis] ? Math.min(delta, 1 - delta) : delta) <= POSITION_TOLERANCE;
      }));
    }
    if (!existing) {
      if (output.length >= MAX_SITES) throw new Error(`The parsed structure exceeds the ${MAX_SITES} source-site limit.`);
      output.push({ ...site, fractional });
    }
    if (!existing) {
      const key = `${site.element}:${bin.join(',')}`;
      if (!buckets.has(key)) buckets.set(key, []);
      buckets.get(key).push(output[output.length - 1]);
    }
  }
  if (output.length > MAX_SITES) throw new Error(`The parsed structure exceeds the ${MAX_SITES} source-site limit.`);
  return output;
}

export function parseCIF(source) {
  const { scalar, loops } = cifDocument(tokenizeCIF(source));
  const cell = cellFromParameters({
    a: requiredScalar(scalar, '_cell_length_a'), b: requiredScalar(scalar, '_cell_length_b'), c: requiredScalar(scalar, '_cell_length_c'),
    alpha: requiredScalar(scalar, '_cell_angle_alpha'), beta: requiredScalar(scalar, '_cell_angle_beta'), gamma: requiredScalar(scalar, '_cell_angle_gamma'),
  });
  const atomLoop = loops.find(loop => loop.headers.some(header => header.startsWith('_atom_site.')));
  if (!atomLoop) throw new Error('CIF does not contain a supported _atom_site loop.');
  const column = (...names) => names.map(name => atomLoop.headers.indexOf(name)).find(index => index >= 0) ?? -1;
  const elementIndex = column('_atom_site.type_symbol', '_atom_site.label_atom_id', '_atom_site.auth_atom_id');
  const xIndex = column('_atom_site.fract_x'), yIndex = column('_atom_site.fract_y'), zIndex = column('_atom_site.fract_z');
  if ([elementIndex, xIndex, yIndex, zIndex].some(index => index < 0)) throw new Error('CIF atom_site loop must include element and fractional x, y, z columns.');
  const occupancyIndex = column('_atom_site.occupancy');
  const asymmetric = atomLoop.rows.map((row, index) => {
    if (occupancyIndex >= 0) {
      if (row[occupancyIndex] === '?' || row[occupancyIndex] === '.') throw new Error(`CIF site ${index + 1} has unknown occupancy; a fully occupied site cannot be inferred.`);
      const occupancy = numericToken(row[occupancyIndex], 'atom occupancy');
      if (Math.abs(occupancy - 1) > 1e-6) throw new Error(`CIF site ${index + 1} has partial occupancy (${occupancy}); this viewer will not infer or duplicate partial sites.`);
    }
    return { element: elementSymbol(row[elementIndex]), fractional: [xIndex, yIndex, zIndex].map(index => numericToken(row[index], 'fractional coordinate')), occupancy: 1 };
  });
  if (!asymmetric.length) throw new Error('CIF atom_site loop contains no sites.');
  const symmetryValues = loops.flatMap(loop => {
    const index = loop.headers.findIndex(header => ['_space_group_symop.operation_xyz', '_symmetry_equiv.pos_as_xyz', '_space_group_symop.magn_operation_xyz'].includes(header));
    return index >= 0 ? loop.rows.map(row => row[index]) : [];
  });
  const operations = symmetryValues.length ? symmetryValues.map(parseSymmetryOperation) : [parseSymmetryOperation('x,y,z')];
  if (operations.length > 384 || asymmetric.length * operations.length > 250_000) throw new Error('CIF symmetry expansion exceeds the bounded operation/candidate-site limit.');
  if (!symmetryValues.length) {
    const number = scalar.get('_space_group_it_number') ?? scalar.get('_space_group.it_number') ?? scalar.get('_symmetry_int_tables_number');
    const group = scalar.get('_space_group_name_h-m_alt') ?? scalar.get('_space_group.name_h-m_alt') ?? scalar.get('_symmetry_space_group_name_h-m');
    if ((number && number !== '?' && number !== '.' && Number(number) !== 1) || (group && !['?', '.', 'p1'].includes(String(group).replace(/\s+/gu, '').toLowerCase()))) throw new Error('Non-P1 CIF requires explicit symmetry operations before constructing a complete periodic cell.');
  }
  for (const operation of operations) validateSymmetryMetric(operation, cell);
  const sites = uniqueSites(asymmetric.flatMap(site => operations.map(operation => ({ ...site, fractional: applySymmetry(operation, site.fractional) }))));
  return { cell, sites, sourceSites: asymmetric.map(site => ({ ...site, fractional: [...site.fractional] })),
    sourceSiteCount: sites.length, asymmetricSiteCount: asymmetric.length,
    warnings: symmetryValues.length ? [] : ['No explicit CIF symmetry operations were supplied; only listed atom_site coordinates were used.'] };
}

export function parseXYZ(source, { latticeVectors, dimensionTypes } = {}) {
  if (typeof source !== 'string') throw new Error('XYZ input must be text.');
  if (new TextEncoder().encode(source).byteLength > MAX_INPUT_BYTES) throw new Error(`XYZ input exceeds the ${MAX_INPUT_BYTES} byte limit.`);
  if (!latticeVectors) throw new Error('XYZ has no crystallographic cell; provide explicit angstrom latticeVectors before treating it as periodic.');
  const cell = validateCell(latticeVectors);
  const lines = source.replace(/\r\n?/gu, '\n').trimEnd().split('\n');
  const count = Number(lines[0]?.trim());
  if (!Number.isInteger(count) || count <= 0 || count > MAX_SITES) throw new Error(`XYZ must begin with a positive atom count no greater than ${MAX_SITES}.`);
  if (lines.length < count + 2) throw new Error('XYZ input ends before all counted atomic sites are present.');
  const rawSites = [];
  for (let index = 0; index < count; index++) {
    const fields = lines[index + 2].trim().split(/\s+/u);
    if (fields.length < 4) throw new Error(`XYZ atom row ${index + 1} must contain an element and three Cartesian coordinates.`);
    const cartesian = fields.slice(1, 4).map(value => numericToken(value, 'XYZ coordinate'));
    rawSites.push({ element: elementSymbol(fields[0]), fractional: cartesianToFractional(cell, cartesian), occupancy: 1 });
  }
  const dimensions = dimensionTypes === undefined ? [1, 1, 1] : dimensionFlags(dimensionTypes);
  const sites = uniqueSites(rawSites, dimensions);
  return { cell, sites, sourceSiteCount: sites.length, asymmetricSiteCount: sites.length, warnings: [],
    ...(dimensionTypes === undefined ? {} : { dimensionTypes: [...dimensions] }) };
}

function repeatAxis(value, axis) {
  if (!Number.isInteger(value) || value < 1 || value > MAX_REPEAT) throw new Error(`Supercell repeat ${axis} must be an integer from 1 to ${MAX_REPEAT}.`);
  return value;
}

export function expandPeriodicStructure(structure, { nx = 1, ny = 1, nz = 1 } = {}) {
  const repeat = [repeatAxis(nx, 'nx'), repeatAxis(ny, 'ny'), repeatAxis(nz, 'nz')];
  const dimensions = structure?.dimensionTypes === undefined ? [1, 1, 1] : dimensionFlags(structure.dimensionTypes);
  if (repeat.some((count, axis) => count > 1 && !dimensions[axis])) throw new Error('Only declared periodic lattice axes may be repeated.');
  const baseCell = validateCell(structure?.cell?.vectors || structure?.cell);
  if (!Array.isArray(structure?.sites) || !structure.sites.length || structure.sites.length > MAX_SITES) throw new Error('A nonempty, bounded periodic site list is required.');
  const sourceSites = uniqueSites(structure.sites, dimensions);
  const total = sourceSites.length * repeat.reduce((product, value) => product * value, 1);
  if (total > MAX_SITES) throw new Error(`The requested supercell has ${total} atoms, exceeding the ${MAX_SITES} atom limit.`);
  const vectors = baseCell.vectors.map((vector, axis) => vector.map(value => value * repeat[axis]));
  const cell = validateCell(vectors);
  const sites = [];
  // Source sites have already been deduplicated in the source cell.
  // Distinct translations must not be merged in the larger cell's coordinates.
  for (let i = 0; i < repeat[0]; i++) for (let j = 0; j < repeat[1]; j++) for (let k = 0; k < repeat[2]; k++) for (const site of sourceSites) {
    const fractional = wrapAlongDimensions(site.fractional, dimensions).map((value, axis) => (value + [i, j, k][axis]) / repeat[axis]);
    sites.push({ element: site.element, fractional, cartesian: fractionalToCartesian(cell, fractional), occupancy: 1 });
  }
  return { sourceCell: baseCell, cell, sites, sourceSiteCount: sourceSites.length, renderedAtomCount: sites.length, repeat,
    ...(structure?.dimensionTypes === undefined ? {} : { dimensionTypes: [...dimensions] }) };
}

export function toXYZ(expanded, { comment = 'Periodic supercell generated from validated lattice geometry.' } = {}) {
  if (!expanded || !Array.isArray(expanded.sites) || !expanded.sites.length || expanded.sites.length > MAX_SITES) throw new Error('A bounded expanded structure is required for XYZ output.');
  const lines = [String(expanded.sites.length), String(comment).replace(/[\r\n]+/gu, ' ')];
  for (const site of expanded.sites) {
    if (!Array.isArray(site.cartesian) || site.cartesian.some(value => !Number.isFinite(value))) throw new Error('XYZ output needs finite Cartesian coordinates for every site.');
    const partial = Array.isArray(expanded.dimensionTypes) && expanded.dimensionTypes.some(flag => !flag);
    lines.push(`${elementSymbol(site.element)} ${site.cartesian.map(value => partial ? String(value) : value.toFixed(8)).join(' ')}`);
  }
  return `${lines.join('\n')}\n`;
}
