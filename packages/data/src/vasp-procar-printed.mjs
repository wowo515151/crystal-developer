import { inspectJson } from '../../contracts/src/json.ts';
import { canonical } from '../../imports/src/json.ts';

const fail = code => { throw Object.assign(new Error('VASP PROCAR inspection withheld.'), { code }); };
const digestPattern = /^[a-f0-9]{64}$/;
const labelPattern = /^[A-Za-z0-9][A-Za-z0-9_.:@/+-]{0,159}$/;
const maxSourceBytes = 8 * 1024 * 1024;
const maxKPoints = 4096, maxBands = 512, maxIons = 512, maxChannels = 32;
const aggregateChannels = new Set(['s', 'p', 'd', 'f']);
const componentChannels = Object.freeze({
  p: new Set(['px', 'py', 'pz']),
  d: new Set(['dxy', 'dyz', 'dz2', 'dxz', 'x2-y2']),
  f: new Set(['fy(3x2-y2)', 'fxyz', 'fyz2', 'fz3', 'fxz2', 'fz(x2-y2)', 'fx(x2-3y2)'])
});
const numeric = '[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[Ee][+-]?\\d+)?';
const numberToken = new RegExp(`^${numeric}$`);
const abortIfNeeded = signal => { if (signal?.aborted) fail('CANCELLED'); };
function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const child of Object.values(value)) deepFreeze(child);
    Object.freeze(value);
  }
  return value;
}

function bytesCopy(sourceBytes) {
  if (!(sourceBytes instanceof Uint8Array) || sourceBytes.byteLength > maxSourceBytes) fail('RESOURCE_LIMIT');
  if (typeof SharedArrayBuffer !== 'undefined' && sourceBytes.buffer instanceof SharedArrayBuffer) fail('VALIDATION_FAILED');
  return new Uint8Array(sourceBytes);
}

async function sha256Bytes(bytes) {
  if (!globalThis.crypto?.subtle) fail('DEPENDENCY_UNAVAILABLE');
  return [...new Uint8Array(await globalThis.crypto.subtle.digest('SHA-256', bytes))]
    .map(value => value.toString(16).padStart(2, '0')).join('');
}

function exactObject(value, keys, optional = []) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) fail('VALIDATION_FAILED');
  const actual = Object.keys(value).sort(), allowed = [...keys].sort();
  for (const key of optional) allowed.push(key);
  allowed.sort();
  if (actual.length !== new Set(actual).size || actual.some(key => !allowed.includes(key)) ||
      keys.some(key => !Object.hasOwn(value, key))) fail('VALIDATION_FAILED');
}

function cloneJson(value, limits) {
  inspectJson(value, limits);
  return JSON.parse(JSON.stringify(value));
}

function validateBinding(input) {
  const binding = cloneJson(input, { maxBytes: 131072, maxDepth: 8, maxNodes: 12000, maxArrayLength: maxIons, maxProperties: 32 });
  exactObject(binding, ['phaseId', 'taskId', 'sourceRunId', 'inputSHA256', 'structureSHA256', 'cellRows', 'cellUnit',
    'siteOrder', 'method', 'spinConvention', 'energyUnit', 'energyZero']);
  for (const key of ['phaseId', 'taskId', 'sourceRunId'])
    if (typeof binding[key] !== 'string' || !labelPattern.test(binding[key])) fail('BINDING_REQUIRED');
  for (const key of ['inputSHA256', 'structureSHA256']) if (!digestPattern.test(binding[key])) fail('BINDING_REQUIRED');
  if (binding.cellUnit !== 'angstrom' || !Array.isArray(binding.cellRows) || binding.cellRows.length !== 3 ||
      binding.cellRows.some(row => !Array.isArray(row) || row.length !== 3 || row.some(value => !Number.isFinite(value)))) fail('BINDING_REQUIRED');
  exactObject(binding.method, ['name', 'version', 'parametersSHA256']);
  if (typeof binding.method.name !== 'string' || !labelPattern.test(binding.method.name) ||
      typeof binding.method.version !== 'string' || !labelPattern.test(binding.method.version) ||
      !digestPattern.test(binding.method.parametersSHA256)) fail('BINDING_REQUIRED');
  if (!['nonmagnetic', 'collinear'].includes(binding.spinConvention) || binding.energyUnit !== 'eV' ||
      typeof binding.energyZero !== 'string' || !binding.energyZero.trim() || binding.energyZero.length > 160) fail('BINDING_REQUIRED');
  if (!Array.isArray(binding.siteOrder) || binding.siteOrder.length < 1 || binding.siteOrder.length > maxIons) fail('BINDING_REQUIRED');
  const ids = new Set();
  for (let index = 0; index < binding.siteOrder.length; index++) {
    const site = binding.siteOrder[index];
    exactObject(site, ['ionIndex', 'siteId', 'element', 'fractional', 'occupancy']);
    if (site.ionIndex !== index + 1 || typeof site.siteId !== 'string' || !labelPattern.test(site.siteId) || ids.has(site.siteId) ||
        typeof site.element !== 'string' || !/^[A-Z][a-z]?$/.test(site.element) || !Array.isArray(site.fractional) ||
        site.fractional.length !== 3 || site.fractional.some(value => !Number.isFinite(value)) ||
        !Number.isFinite(site.occupancy) || site.occupancy < 0 || site.occupancy > 1) fail('BINDING_REQUIRED');
    ids.add(site.siteId);
  }
  return binding;
}

function validateSelector(input, pinned) {
  const keys = ['spinComponent', 'kOccurrenceIndex', 'bandNumber', 'ionIndex', 'channel'];
  if (pinned) keys.push('sourceSHA256', 'bindingSHA256', 'selectionSHA256');
  const selection = cloneJson(input, { maxBytes: 4096, maxDepth: 3, maxNodes: 32, maxArrayLength: 8, maxProperties: 8 });
  exactObject(selection, keys);
  if (!Number.isSafeInteger(selection.spinComponent) || selection.spinComponent < 1 || selection.spinComponent > 2 ||
      !Number.isSafeInteger(selection.kOccurrenceIndex) || selection.kOccurrenceIndex < 0 ||
      !Number.isSafeInteger(selection.bandNumber) || selection.bandNumber < 1 ||
      !Number.isSafeInteger(selection.ionIndex) || selection.ionIndex < 1 ||
      typeof selection.channel !== 'string' || !/^[A-Za-z0-9()+_-]{1,32}$/.test(selection.channel)) fail('VALIDATION_FAILED');
  if (pinned && (!digestPattern.test(selection.sourceSHA256) || !digestPattern.test(selection.bindingSHA256) ||
      !digestPattern.test(selection.selectionSHA256))) fail('VALIDATION_FAILED');
  return selection;
}

function numericField(token) {
  if (typeof token !== 'string' || token.length > 32 || !numberToken.test(token)) fail('MALFORMED_NUMBER');
  const value = Number(token);
  if (!Number.isFinite(value) || Math.abs(value) > 1e6) fail('MALFORMED_NUMBER');
  if (value === 0 && /[1-9]/.test(token.split(/[Ee]/, 1)[0])) fail('MALFORMED_NUMBER');
  return { token, value };
}

function uncertainty(token) {
  const [mantissa, exponentText] = token.toLowerCase().split('e');
  const exponent = exponentText === undefined ? 0 : Number(exponentText);
  const decimalPlaces = mantissa.includes('.') ? mantissa.length - mantissa.indexOf('.') - 1 : 0;
  if (!Number.isSafeInteger(exponent) || Math.abs(exponent) > 32) fail('MALFORMED_NUMBER');
  const unit = 10 ** (exponent - decimalPlaces);
  if (!Number.isFinite(unit) || unit === 0 || unit > 0.1) fail('MALFORMED_NUMBER');
  return unit / 2;
}

function checkRoundedSum(values, target) {
  const sum = values.reduce((total, value) => total + value.value, 0);
  const tolerance = values.reduce((total, value) => total + uncertainty(value.token), uncertainty(target.token)) +
    Number.EPSILON * (Math.abs(sum) + Math.abs(target.value) + 1) * 4;
  if (Math.abs(sum - target.value) > tolerance) fail('MALFORMED_TOTAL');
}

function nextLine(lines, cursor) {
  while (cursor < lines.length && !lines[cursor].trim()) cursor++;
  if (cursor >= lines.length) fail('INCOMPLETE_TABLE');
  return [lines[cursor], cursor + 1];
}

function parseCount(token, max) {
  const value = Number(token);
  if (!Number.isSafeInteger(value) || value < 1 || value > max) fail('RESOURCE_LIMIT');
  return value;
}

function parseRow(line, expectedLabel, columns, ionCount) {
  const pieces = line.trim().split(/\s+/);
  const first = pieces[0];
  if ((expectedLabel === 'tot' && first !== 'tot') ||
      (expectedLabel !== 'tot' && (!/^\d+$/.test(first) || Number(first) !== expectedLabel)) ||
      pieces.length !== columns.length + 1) fail('INCOMPLETE_TABLE');
  const values = pieces.slice(1).map(numericField);
  if (values.some(value => value.value < 0)) fail('INVALID_PROJECTION');
  return { ionIndex: expectedLabel === 'tot' ? null : expectedLabel, values, ionCount };
}

function validateTableTotals(ionRows, totalRow, channels) {
  const channelCount = channels.length - 1;
  for (const row of ionRows) checkRoundedSum(row.values.slice(0, channelCount), row.values[channelCount]);
  for (let channel = 0; channel < channels.length; channel++)
    checkRoundedSum(ionRows.map(row => row.values[channel]), totalRow.values[channel]);
  checkRoundedSum(totalRow.values.slice(0, channelCount), totalRow.values[channelCount]);
}

function validateChannels(channels) {
  if (!channels.includes('tot') || channels.at(-1) !== 'tot') fail('INVALID_CHANNELS');
  const supported = new Set(['tot', ...aggregateChannels, ...Object.values(componentChannels).flatMap(group => [...group])]);
  if (channels.some(channel => !supported.has(channel))) fail('UNSUPPORTED_CHANNELS');
  for (const shell of ['p', 'd', 'f']) {
    const components = componentChannels[shell];
    const hasAggregate = channels.includes(shell), present = channels.filter(channel => components.has(channel));
    if (hasAggregate && present.length || present.length && present.length !== components.size) fail('AMBIGUOUS_CHANNELS');
  }
  return channels;
}

function parseProcar(text, binding, signal) {
  if (/\b(?:noncollinear|non-collinear|spinor|magnetization)\b|spin\s+component\s+[34]\b/i.test(text)) fail('UNSUPPORTED_SPINOR');
  const lines = text.split(/\r?\n/u);
  let cursor = 0;
  let headerLine;
  [headerLine, cursor] = nextLine(lines, cursor);
  if (/^\s*PROCAR(?:\s+.*)?$/i.test(headerLine)) [headerLine, cursor] = nextLine(lines, cursor);
  const headerMatch = headerLine.match(/^\s*#\s*of\s*k-points:\s*(\d+)\s+#\s*of\s*bands:\s*(\d+)\s+#\s*of\s*ions:\s*(\d+)\s*$/i);
  if (!headerMatch) fail('INVALID_HEADER');
  const kCount = parseCount(headerMatch[1], maxKPoints), bandCount = parseCount(headerMatch[2], maxBands), ionCount = parseCount(headerMatch[3], maxIons);
  if (ionCount !== binding.siteOrder.length) fail('BINDING_MISMATCH');
  const spinCount = binding.spinConvention === 'collinear' ? 2 : 1;
  const blocks = [];
  let channelSignature = null;
  const kPattern = new RegExp(`^\\s*k-point\\s+(\\d+)\\s*:\\s*(${numeric})\\s+(${numeric})\\s+(${numeric})\\s+weight\\s*=\\s*(${numeric})\\s*$`, 'i');
  const bandPattern = new RegExp(`^\\s*band\\s+(\\d+)\\s+#\\s*energy\\s+(${numeric})\\s+#\\s*occ\\.\\s+(${numeric})\\s*$`, 'i');
  for (let spinComponent = 1; spinComponent <= spinCount; spinComponent++) {
    abortIfNeeded(signal);
    let line;
    [line, cursor] = nextLine(lines, cursor);
    if (binding.spinConvention === 'collinear') {
      const spinMatch = line.match(/^\s*spin\s+component\s+(\d+)\s*$/i);
      if (!spinMatch || Number(spinMatch[1]) !== spinComponent) fail('UNSUPPORTED_SPIN');
      [line, cursor] = nextLine(lines, cursor);
    } else {
      const spinMatch = line.match(/^\s*spin\s+component\s+(\d+)\s*$/i);
      if (spinMatch) {
        if (Number(spinMatch[1]) !== 1) fail('UNSUPPORTED_SPIN');
        [line, cursor] = nextLine(lines, cursor);
      }
    }
    const points = [];
    for (let kOccurrenceIndex = 0; kOccurrenceIndex < kCount; kOccurrenceIndex++) {
      abortIfNeeded(signal);
      const km = line.match(kPattern);
      if (!km || Number(km[1]) !== kOccurrenceIndex + 1) fail('INCOMPLETE_TABLE');
      const kPoint = { printedKPointIndex: Number(km[1]), kRaw: km.slice(2, 5).map(Number), weight: Number(km[5]), bands: [] };
      if (kPoint.kRaw.some(value => !Number.isFinite(value)) || !Number.isFinite(kPoint.weight) || kPoint.weight < 0) fail('INVALID_K_POINT');
      for (let bandNumber = 1; bandNumber <= bandCount; bandNumber++) {
        [line, cursor] = nextLine(lines, cursor);
        const bm = line.match(bandPattern);
        if (!bm || Number(bm[1]) !== bandNumber) fail('INCOMPLETE_TABLE');
        const energy = numericField(bm[2]), occupation = numericField(bm[3]);
        if (occupation.value < 0) fail('INVALID_OCCUPATION');
        let channelLine;
        [channelLine, cursor] = nextLine(lines, cursor);
        const channelPieces = channelLine.trim().split(/\s+/);
        if (channelPieces[0]?.toLowerCase() !== 'ion' || channelPieces.length < 3 || channelPieces.at(-1) !== 'tot') fail('INVALID_CHANNELS');
        const channels = validateChannels(channelPieces.slice(1));
        if (channels.length > maxChannels || new Set(channels).size !== channels.length || channels.some(channel => !/^[A-Za-z0-9()+_-]{1,32}$/.test(channel))) fail('INVALID_CHANNELS');
        if (channelSignature === null) channelSignature = channels.join('\u0000');
        else if (channelSignature !== channels.join('\u0000')) fail('AMBIGUOUS_CHANNELS');
        const ionRows = [];
        for (let ionIndex = 1; ionIndex <= ionCount; ionIndex++) {
          let rowLine;
          [rowLine, cursor] = nextLine(lines, cursor);
          ionRows.push(parseRow(rowLine, ionIndex, channels, ionCount));
        }
        let totalLine;
        [totalLine, cursor] = nextLine(lines, cursor);
        const totalRow = parseRow(totalLine, 'tot', channels, ionCount);
        validateTableTotals(ionRows, totalRow, channels);
        kPoint.bands.push({ bandNumber, energyEV: energy.value, energyToken: energy.token,
          occupation: occupation.value, occupationToken: occupation.token, channels, ionRows, totalRow });
        if (bandNumber < bandCount) [line, cursor] = nextLine(lines, cursor);
      }
      points.push(kPoint);
      if (kOccurrenceIndex + 1 < kCount) [line, cursor] = nextLine(lines, cursor);
    }
    if (blocks.length) {
      const firstPoints = blocks[0].points;
      for (let index = 0; index < points.length; index++) {
        const first = firstPoints[index], current = points[index];
        if (first.printedKPointIndex !== current.printedKPointIndex || first.weight !== current.weight ||
            first.kRaw.some((value, axis) => value !== current.kRaw[axis])) fail('SPIN_K_SEQUENCE_MISMATCH');
      }
    }
    blocks.push({ spinComponent, points });
  }
  while (cursor < lines.length && !lines[cursor].trim()) cursor++;
  if (cursor !== lines.length) fail('EXTRA_TABLE_DATA');
  return { kCount, bandCount, ionCount, blocks };
}

export async function vaspProcarBindingSHA256(bindingInput) {
  const binding = validateBinding(bindingInput);
  return sha256Bytes(new TextEncoder().encode(canonical(binding)));
}

/** Bind a chosen printed state to the exact supplied bytes and ordered caller metadata. */
export async function pinVaspProcarSelection(sourceBytesInput, bindingInput, selectorInput) {
  const bytes = bytesCopy(sourceBytesInput), binding = validateBinding(bindingInput), selector = validateSelector(selectorInput, false);
  const sourceSHA256 = await sha256Bytes(bytes), bindingSHA256 = await sha256Bytes(new TextEncoder().encode(canonical(binding)));
  const selectionSHA256 = await sha256Bytes(new TextEncoder().encode(canonical({ ...selector, sourceSHA256, bindingSHA256 })));
  return Object.freeze({ ...selector, sourceSHA256, bindingSHA256, selectionSHA256 });
}

/** Inspect only complete scalar or collinear printed tables. This never proves source rights or a scientific task match. */
export async function inspectVaspProcarPrinted(sourceBytesInput, bindingInput, selectionInput, signal) {
  abortIfNeeded(signal);
  const bytes = bytesCopy(sourceBytesInput), binding = validateBinding(bindingInput), selection = validateSelector(selectionInput, true);
  const sourceSHA256 = await sha256Bytes(bytes), bindingSHA256 = await sha256Bytes(new TextEncoder().encode(canonical(binding)));
  abortIfNeeded(signal);
  if (selection.sourceSHA256 !== sourceSHA256 || selection.bindingSHA256 !== bindingSHA256) fail('STALE_SELECTION');
  const selectionSHA256 = await sha256Bytes(new TextEncoder().encode(canonical({
    spinComponent: selection.spinComponent, kOccurrenceIndex: selection.kOccurrenceIndex,
    bandNumber: selection.bandNumber, ionIndex: selection.ionIndex, channel: selection.channel,
    sourceSHA256, bindingSHA256
  })));
  abortIfNeeded(signal);
  if (selection.selectionSHA256 !== selectionSHA256) fail('STALE_SELECTION');
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); }
  catch { fail('INVALID_ENCODING'); }
  const table = parseProcar(text, binding, signal);
  const expectedSpinCount = binding.spinConvention === 'collinear' ? 2 : 1;
  if (table.blocks.length !== expectedSpinCount || selection.spinComponent > expectedSpinCount ||
      selection.kOccurrenceIndex >= table.kCount || selection.bandNumber > table.bandCount || selection.ionIndex > table.ionCount) fail('STALE_SELECTION');
  const block = table.blocks[selection.spinComponent - 1], point = block.points[selection.kOccurrenceIndex], band = point.bands[selection.bandNumber - 1];
  const channelIndex = band.channels.indexOf(selection.channel);
  if (channelIndex < 0) fail('STALE_SELECTION');
  const ion = band.ionRows[selection.ionIndex - 1], site = binding.siteOrder[selection.ionIndex - 1], printed = ion.values[channelIndex];
  const channel = selection.channel;
  const channelScope = channel === 'tot' ? 'ion-total-across-printed-channels'
    : channel === 's' ? 's-shell-channel'
      : aggregateChannels.has(channel) ? 'aggregate-angular-shell-channel'
        : 'individual-real-harmonic-channel';
  return deepFreeze({
    schema: 'vasp-procar-printed-review@1', sourceSHA256, sourceBytes: bytes.byteLength, bindingSHA256, selectionSHA256,
    binding, metadataBinding: 'caller-supplied, exact ordered metadata pinned by digest; not independently verified',
    sourceVerified: false, rightsVerified: false, scientificValidation: 'not-performed', admission: 'none',
    coverage: { kOccurrences: table.kCount, bandsPerOccurrence: table.bandCount, ionsPerBand: table.ionCount,
      spinComponents: table.blocks.map(row => row.spinComponent),
      spinKSequenceStatus: table.blocks.length === 1 ? 'single-component' : 'coordinates-and-weights-match-across-components',
      tableStatus: 'all advertised rows and component totals parsed' },
    state: { spinConvention: binding.spinConvention, spinComponent: selection.spinComponent,
      kOccurrenceIndex: selection.kOccurrenceIndex, printedKPointIndex: point.printedKPointIndex,
      kRaw: point.kRaw, kPointWeight: point.weight, bandNumber: band.bandNumber, energyEV: band.energyEV,
      energyToken: band.energyToken, occupation: band.occupation, ionIndex: site.ionIndex,
      siteId: site.siteId, element: site.element, siteFractional: site.fractional, siteOccupancy: site.occupancy,
      channel, rawPrintedValue: printed.value, rawPrintedToken: printed.token, channelScope,
      totalVsM: 'The selected value is the one raw printed column. Aggregate p/d/f channels are unresolved across components; individual component labels are real-harmonic projections, not pure magnetic-quantum-number m values. tot is a printed ion total. Channels are never summed or relabeled.',
      spinorInterpretation: 'not-supported' },
    scope: 'Read-only exact-byte PROCAR parsing plus caller metadata binding. No source, rights, phase, method or task assertion is independently verified; no normalization, reconstruction, scoring or admission.'
  });
}
