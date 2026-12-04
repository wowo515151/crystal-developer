const MAX_TEXT_BYTES = 32 * 1024 * 1024;
const MAX_VOXELS = 1_000_000;
const BOHR_ANGSTROM = 0.529177210903;

function finiteList(line, count, label) {
  const fields = line.trim().split(/\s+/);
  if (fields.length < count) throw new Error(`Volume ${label} row is incomplete.`);
  const values = fields.slice(0, count).map(Number);
  if (values.some(value => !Number.isFinite(value))) throw new Error(`Volume ${label} contains a non-finite number.`);
  return values;
}

function decodeText(input) {
  if (typeof input !== 'string') throw new TypeError('Volume data must be text.');
  if (new TextEncoder().encode(input).byteLength > MAX_TEXT_BYTES) throw new Error('Volume text exceeds the 32 MiB input limit.');
  if (input.includes('\0')) throw new Error('Binary volume content is not accepted.');
  return input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
}

function productWithin(dimensions) {
  const product = dimensions.reduce((a, b) => a * b, 1);
  if (!Number.isSafeInteger(product) || product < 1 || product > MAX_VOXELS) {
    throw new Error(`Volume grid must contain between 1 and ${MAX_VOXELS.toLocaleString()} voxels.`);
  }
  return product;
}

function axesAreSingular(axes) {
  const dot = (u, v) => u.reduce((sum, value, i) => sum + value * v[i], 0);
  const cross = (u, v) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const [a, b, c] = axes; const denominator = Math.hypot(...a) * Math.hypot(...b) * Math.hypot(...c);
  return !Number.isFinite(denominator) || denominator === 0 || Math.abs(dot(a, cross(b, c))) <= denominator * 1e-10;
}

/** Parse Gaussian CUBE without allocating a second full-size value array. Grid axes and origin are retained. */
export function parseCube(input) {
  const text = decodeText(input);
  const lines = text.split('\n');
  if (lines.length < 7) throw new Error('CUBE volume is missing its header.');
  const atomHeader = finiteList(lines[2], 4, 'atom/origin');
  if (!Number.isSafeInteger(atomHeader[0])) throw new Error('CUBE atom count must be an integer.');
  const signedAtoms = Math.trunc(atomHeader[0]);
  if (!Number.isSafeInteger(signedAtoms) || Math.abs(signedAtoms) > 25_000) throw new Error('CUBE atom count is outside the supported range.');
  const dimensions = [];
  const axes = [];
  let angstrom = null;
  for (let axis = 0; axis < 3; axis++) {
    const row = finiteList(lines[3 + axis], 4, `grid ${axis + 1}`);
    if (!Number.isSafeInteger(row[0])) throw new Error('CUBE grid dimensions must be integers.');
    const count = Math.trunc(row[0]);
    if (!Number.isSafeInteger(count) || count === 0) throw new Error('CUBE grid dimensions must be nonzero integers.');
    const currentAngstrom = count < 0;
    if (angstrom !== null && angstrom !== currentAngstrom) throw new Error('CUBE grid axes use inconsistent Bohr/angstrom conventions.');
    angstrom = currentAngstrom;
    dimensions.push(Math.abs(count));
    axes.push(row.slice(1));
  }
  if (axesAreSingular(axes)) throw new Error('CUBE grid axes are zero or singular.');
  const voxelCount = productWithin(dimensions);
  const atomCount = Math.abs(signedAtoms);
  let cursor = 6;
  const atoms = [];
  for (let index = 0; index < atomCount; index++, cursor++) {
    if (!lines[cursor]) throw new Error('CUBE atom list is truncated.');
    const atom = finiteList(lines[cursor], 5, `atom ${index + 1}`);
    if (!Number.isSafeInteger(atom[0])) throw new Error(`CUBE atom ${index + 1} atomic number must be an integer.`);
    const atomicNumber = Math.trunc(atom[0]);
    if (atomicNumber < 0 || atomicNumber > 118) throw new Error('CUBE atom has an invalid atomic number.');
    atoms.push({ atomicNumber, charge: atom[1], position: atom.slice(2, 5) });
  }
  let orbitalIds = [];
  let valueCount = voxelCount;
  if (signedAtoms < 0) {
    const headerTokens = [];
    while (cursor < lines.length && headerTokens.length < 65) {
      const row = lines[cursor].trim().split(/\s+/).filter(Boolean);
      if (!row.length) { cursor++; continue; }
      if (row.some(token => !Number.isFinite(Number(token)))) throw new Error('CUBE orbital ID list must contain only numeric IDs.');
      headerTokens.push(...row.map(Number));
      cursor++;
      const n = headerTokens[0];
      if (Number.isSafeInteger(n) && n >= 1 && n <= 64 && headerTokens.length >= n + 1) {
        if (headerTokens.length !== n + 1) throw new Error('CUBE orbital ID row contains extra tokens.');
        break;
      }
    }
    const n = headerTokens[0];
    if (!Number.isSafeInteger(n) || n < 1 || n > 64 || headerTokens.length < n + 1) throw new Error('CUBE orbital ID list is invalid or truncated.');
    orbitalIds = headerTokens.slice(1, n + 1);
    if (orbitalIds.some(id => !Number.isSafeInteger(id))) throw new Error('CUBE orbital IDs must be integers.');
    valueCount *= n;
  } else {
    let headerLine = cursor;
    while (headerLine < lines.length && !lines[headerLine].trim()) headerLine++;
    const candidate = (lines[headerLine] || '').trim().split(/\s+/).filter(Boolean);
    const valuesAfterHeader = lines.slice(headerLine + 1).join(' ').trim().split(/\s+/).filter(Boolean);
    const nval = candidate.length === 1 ? Number(candidate[0]) : NaN;
    if (Number.isSafeInteger(nval) && nval >= 1 && nval <= 64 && valuesAfterHeader.length === nval * voxelCount) {
      if (nval > 1) throw new Error('Positive-NATOMS CUBE NVAL>1 fields are unsupported; use a negative-NATOMS orbital-ID file.');
      cursor = headerLine + 1;
    }
  }
  if (valueCount > MAX_VOXELS) throw new Error('Multi-orbital CUBE value count exceeds the one-million-value limit.');
  const tokens = lines.slice(cursor).join(' ').trim().split(/\s+/).filter(Boolean);
  if (tokens.length !== valueCount) throw new Error(`CUBE declares ${valueCount} values but contains ${tokens.length}.`);
  const values = new Float32Array(valueCount);
  for (let index = 0; index < tokens.length; index++) {
    const value = Number(tokens[index]);
    if (!Number.isFinite(value) || Math.abs(value) > 3.4e38) throw new Error('CUBE contains a non-finite or out-of-range value.');
    values[index] = value;
  }
  const factor = angstrom ? 1 : BOHR_ANGSTROM;
  return Object.freeze({ format: 'cube', voxelCount, valueCount, dimensions: Object.freeze(dimensions),
    origin: Object.freeze(atomHeader.slice(1).map(value => value * factor)),
    axes: Object.freeze(axes.map(row => Object.freeze(row.map(value => value * factor)))),
    atoms: Object.freeze(atoms.map(atom => Object.freeze({ ...atom, position: Object.freeze(atom.position.map(value => value * factor)) }))),
    orbitalIds: Object.freeze(orbitalIds), datasetCount: orbitalIds.length || 1, dataStartLine: cursor, inputUnits: angstrom ? 'angstrom' : 'bohr', units: 'angstrom', values });
}

/** Keep every stride-N source voxel for bounded interactive rendering. */
export function sampleCubeText(input, { stride = 2, maxSourceVoxels = 3_000_000, maxOutputVoxels = 300_000 } = {}) {
  const text = decodeText(input);
  if (!Number.isSafeInteger(stride) || stride < 1 || stride > 8) throw new Error('CUBE display sampling stride is outside the supported range.');
  let cursor = 0;
  const nextLine = () => {
    const end = text.indexOf('\n', cursor);
    if (end < 0) { const line = text.slice(cursor); cursor = text.length; return line; }
    const line = text.slice(cursor, end); cursor = end + 1; return line;
  };
  const header = [];
  for (let i = 0; i < 6; i++) {
    const line = nextLine();
    if (line === '' && i < 5) throw new Error('CUBE source header is truncated.');
    header.push(line);
  }
  const atomHeader = finiteList(header[2], 4, 'atom/origin');
  if (!Number.isSafeInteger(atomHeader[0]) || atomHeader[0] <= 0 || atomHeader[0] > 512) throw new Error('Sampled CUBE requires a positive source atom count within the viewer limit.');
  const atomCount = Math.trunc(atomHeader[0]);
  const dimensions = [];
  const axisRows = [];
  let angstrom = null;
  for (let axis = 0; axis < 3; axis++) {
    const row = finiteList(header[3 + axis], 4, `grid ${axis + 1}`);
    if (!Number.isSafeInteger(row[0]) || row[0] === 0) throw new Error('CUBE source dimensions are invalid.');
    const usesAngstrom = row[0] < 0;
    if (angstrom !== null && angstrom !== usesAngstrom) throw new Error('CUBE axes use inconsistent source coordinate units.');
    angstrom = usesAngstrom;
    dimensions.push(Math.abs(Math.trunc(row[0])));
    axisRows.push(row.slice(1));
  }
  const sourceVoxelCount = dimensions.reduce((product, value) => product * value, 1);
  if (!Number.isSafeInteger(sourceVoxelCount) || sourceVoxelCount < 1 || sourceVoxelCount > maxSourceVoxels) throw new Error('CUBE source grid exceeds its bounded sampling limit.');
  const sampledDimensions = dimensions.map(value => Math.floor((value - 1) / stride) + 1);
  const sampledVoxelCount = sampledDimensions.reduce((product, value) => product * value, 1);
  if (!Number.isSafeInteger(sampledVoxelCount) || sampledVoxelCount < 1 || sampledVoxelCount > maxOutputVoxels) throw new Error('Sampled CUBE exceeds the interactive renderer voxel limit.');
  const atomLines = [];
  for (let i = 0; i < atomCount; i++) {
    const line = nextLine();
    const atom = finiteList(line, 5, `atom ${i + 1}`);
    if (!Number.isSafeInteger(atom[0]) || atom[0] < 1 || atom[0] > 118) throw new Error(`CUBE source atom ${i + 1} has an invalid atomic number.`);
    atomLines.push(line);
  }
  const headerLines = [...header.slice(0, 2), `${atomCount} ${atomHeader.slice(1).join(' ')}`,
    ...axisRows.map((row, index) => `${Math.sign(angstrom ? -1 : 1) * sampledDimensions[index]} ${row.map(value => value * stride).join(' ')}`),
    ...atomLines];
  headerLines[0] = `${header[0]} · display samples every ${stride} source grid points`;
  const nx = dimensions[0], ny = dimensions[1], nz = dimensions[2];
  const sampledRows = [];
  const currentRow = [];
  let sampledCount = 0;
  let valueIndex = 0;
  const scalarTokens = /\S+/gu;
  scalarTokens.lastIndex = cursor;
  let match;
  while ((match = scalarTokens.exec(text)) !== null) {
    const value = Number(match[0]);
    if (!Number.isFinite(value) || Math.abs(value) > 3.4e38) throw new Error('CUBE source contains a non-finite or out-of-range scalar value.');
    if (valueIndex >= sourceVoxelCount) throw new Error('CUBE contains more scalar values than its source grid declares.');
    const x = Math.floor(valueIndex / (ny * nz));
    const y = Math.floor((valueIndex - x * ny * nz) / nz);
    const z = valueIndex - x * ny * nz - y * nz;
    if (x % stride === 0 && y % stride === 0 && z % stride === 0) {
      currentRow.push(match[0]); sampledCount++;
      if (currentRow.length === 6) sampledRows.push(currentRow.splice(0).join(' '));
    }
    valueIndex++;
  }
  if (currentRow.length) sampledRows.push(currentRow.join(' '));
  if (valueIndex !== sourceVoxelCount || sampledCount !== sampledVoxelCount) throw new Error('CUBE source scalar count or sampled coordinate count is inconsistent with its dimensions.');
  return Object.freeze({ text: `${headerLines.join('\n')}\n${sampledRows.join('\n')}\n`, sourceDimensions: Object.freeze(dimensions),
    dimensions: Object.freeze(sampledDimensions), stride, sourceVoxelCount, voxelCount: sampledVoxelCount,
    sourceUnits: angstrom ? 'angstrom' : 'bohr', valuesUnchanged: true, sourceHeader: Object.freeze(header.slice(0, 2)) });
}

/** Build a canonical bohr CUBE with one scalar field for renderer APIs. */
export function singleFieldCube(input, parsed, values, datasetIndex = 0) {
  const lines = decodeText(input).split('\n');
  if (parsed?.format !== 'cube' || !(values instanceof Float32Array) || values.length !== parsed.voxelCount) throw new Error('A valid scalar CUBE field is required.');
  if (!Number.isSafeInteger(datasetIndex) || datasetIndex < 0 || datasetIndex >= parsed.datasetCount) throw new Error('CUBE orbital dataset index is out of range.');
  // parseCube normalizes every input grid and atom coordinate to angstroms.
  // The emitted canonical CUBE uses positive grid counts, whose coordinates are bohr.
  const factor = 1 / BOHR_ANGSTROM;
  const origin = parsed.origin.map(value => value * factor);
  const prefix = [lines[0], lines[1], `${parsed.atoms.length} ${origin.map(value => value.toExponential(9)).join(' ')}`];
  parsed.dimensions.forEach((dimension, axis) => prefix.push(`${dimension} ${parsed.axes[axis].map(value => (value * factor).toExponential(9)).join(' ')}`));
  for (const atom of parsed.atoms) prefix.push(`${atom.atomicNumber} ${atom.charge.toExponential(9)} ${atom.position.map(value => (value * factor).toExponential(9)).join(' ')}`);
  const data = [];
  for (let i = 0; i < parsed.voxelCount; i += 6) data.push(Array.from(values.subarray(i, Math.min(i + 6, parsed.voxelCount)), value => Number(value).toExponential(6)).join(' '));
  return `${prefix.join('\n')}\n${data.join('\n')}\n`;
}

/** Parse OpenDX regular-grid scalar fields, rejecting non-axis-aligned grids until renderer matrix support is proven. */
export function parseOpenDx(input) {
  const text = decodeText(input);
  const lines = text.split('\n');
  const countsLine = lines.find(line => /^\s*object\s+\S+\s+class\s+gridpositions\s+counts\s+/i.test(line));
  const originLine = lines.find(line => /^\s*origin\s+/i.test(line));
  const deltaLines = lines.filter(line => /^\s*delta\s+/i.test(line));
  const counts = countsLine && countsLine.trim().split(/\s+/).slice(-3).map(Number);
  if (!counts || counts.some(n => !Number.isSafeInteger(n) || n < 1)) throw new Error('OpenDX grid counts are invalid.');
  const voxelCount = productWithin(counts);
  if (!originLine || deltaLines.length < 3) throw new Error('OpenDX origin or grid axes are missing.');
  const origin = finiteList(originLine.replace(/^\s*origin\s+/i, ''), 3, 'origin');
  const axes = deltaLines.slice(0, 3).map(line => finiteList(line.replace(/^\s*delta\s+/i, ''), 3, 'axis'));
  if (axesAreSingular(axes)) throw new Error('OpenDX grid axes are zero or singular.');
  const offAxis = axes.some((row, i) => row.some((v, j) => i !== j && Math.abs(v) > 1e-12));
  if (offAxis) throw new Error('OpenDX oblique grids are not rendered because volume matrix behavior is not verified.');
  const arrayLine = lines.findIndex(line => /\bclass\s+array\b/i.test(line));
  if (arrayLine < 0) throw new Error('OpenDX scalar array declaration is missing.');
  const declaration = lines[arrayLine];
  if (/\bdata\s+file\b|\bbinary\b/i.test(declaration)) throw new Error('Binary OpenDX arrays are not supported; import a text data-follows scalar array.');
  const array = declaration.match(/\bclass\s+array\b.*?\btype\s+(?:double|float|int|integer|short|byte)\b.*?\brank\s+(\d+)\b.*?\bitems\s+(\d+)\b/i);
  if (!array) throw new Error('OpenDX array declaration must provide a supported numeric type, rank, and item count.');
  if (Number(array[1]) !== 0) throw new Error('OpenDX vector and tensor arrays are not supported; the field must have scalar rank 0.');
  if (Number(array[2]) !== voxelCount) throw new Error(`OpenDX scalar array declares ${array[2]} items but grid contains ${voxelCount} voxels.`);
  if (!/\bdata\s+follows\b/i.test(declaration)) throw new Error('OpenDX scalar text data-follows section is missing.');
  const dataStart = arrayLine;
  const tokens = [];
  for (const line of lines.slice(dataStart + 1)) {
    if (tokens.length >= voxelCount) break;
    const row = line.trim().split(/\s+/).filter(Boolean);
    for (const token of row) { if (tokens.length >= voxelCount) break; tokens.push(token); }
  }
  if (tokens.length < voxelCount) throw new Error(`OpenDX declares ${voxelCount} values but is truncated.`);
  const values = new Float32Array(voxelCount);
  for (let i = 0; i < voxelCount; i++) {
    const value = Number(tokens[i]);
    if (!Number.isFinite(value) || Math.abs(value) > 3.4e38) throw new Error('OpenDX contains a non-finite or out-of-range value.');
    values[i] = value;
  }
  return Object.freeze({ format: 'dx', voxelCount, valueCount: voxelCount, dimensions: Object.freeze(counts),
    origin: Object.freeze(origin), axes: Object.freeze(axes.map(row => Object.freeze(row))), atoms: Object.freeze([]), orbitalIds: Object.freeze([]), units: 'unspecified', values });
}

export async function decodeVolumeFile(file, { maxBytes = MAX_TEXT_BYTES, decompress = globalThis.DecompressionStream } = {}) {
  if (!file || typeof file.arrayBuffer !== 'function') throw new TypeError('Choose a local volume file.');
  if (file.size > maxBytes) throw new Error('Compressed volume exceeds the input byte limit.');
  const name = String(file.name || '').toLowerCase();
  let bytes = new Uint8Array(await file.arrayBuffer());
  let format = name.endsWith('.dx') || name.endsWith('.dx.gz') ? 'dx' : name.endsWith('.cube') || name.endsWith('.cub') || name.endsWith('.cube.gz') || name.endsWith('.cub.gz') ? 'cube' : null;
  if (!format) throw new Error('Supported volume imports are CUBE, CUB, OpenDX, and their gzip forms.');
  if (name.endsWith('.gz')) {
    if (typeof decompress !== 'function') throw new Error('This browser does not support bounded gzip volume decoding.');
    const stream = new Blob([bytes]).stream().pipeThrough(new decompress('gzip'));
    const reader = stream.getReader(); const chunks = []; let total = 0;
    try {
      for (;;) {
        const { value, done } = await reader.read(); if (done) break;
        total += value.byteLength;
        if (total > maxBytes) { await reader.cancel(); throw new Error('Decompressed volume exceeds the 32 MiB input limit.'); }
        chunks.push(value);
      }
    } finally { reader.releaseLock?.(); }
    bytes = new Uint8Array(total); let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  }
  const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  const grid = format === 'cube' ? parseCube(text) : parseOpenDx(text);
  return Object.freeze({ format, text, grid });
}

export const VOLUME_LIMITS = Object.freeze({ maxTextBytes: MAX_TEXT_BYTES, maxVoxels: MAX_VOXELS });
