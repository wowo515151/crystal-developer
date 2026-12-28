import { inspectJson } from '../../contracts/src/json.ts';

const fail = code => { throw Object.assign(new Error('QE projection review withheld.'), { code }); };
const hash = async text => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map(x => x.toString(16).padStart(2, '0')).join('');
const digestPattern = /^[a-f0-9]{64}$/;
const number = '[+-]?(?:\\d+(?:\\.\\d*)?|\\.\\d+)(?:[Ee][+-]?\\d+)?';
const termPattern = () => new RegExp(`(${number})\\s*\\*\\s*\\[\\s*#\\s*(\\d+)\\s*\\]`, 'g');
const abortIfNeeded = signal => { if (signal?.aborted) fail('CANCELLED'); };

// Hash the same wire record that supplies the ordered atoms, even across async yields.
function bindingJSON(binding) {
  inspectJson(binding, { maxBytes: 8 * 1024 * 1024, maxArrayLength: 100000, maxNodes: 650000 });
  return JSON.stringify(binding);
}

export async function qeProjwfcBindingSHA256(binding) {
  return hash(bindingJSON(binding));
}

export async function pinQeProjwfcSelection(sourceText, binding, selection) {
  const encoded = bindingJSON(binding);
  inspectJson(selection);
  const pick = JSON.parse(JSON.stringify(selection));
  const [sourceSHA256, bindingSHA256] = await Promise.all([hash(sourceText), hash(encoded)]);
  return Object.freeze({ ...pick, sourceSHA256, bindingSHA256 });
}

function parseTerms(body, band, states, allowTrailingPlus = false) {
  const term = termPattern(); let match, count = 0;
  while ((match = term.exec(body))) {
    const printedWeight = Number(match[1]), stateNumber = Number(match[2]);
    if (!Number.isFinite(printedWeight) || printedWeight < 0 || match[1].startsWith('-') || printedWeight > 1 ||
        !states.has(stateNumber) || band.terms.some(row => row.stateNumber === stateNumber)) fail('INVALID_PSI_TERMS');
    band.terms.push({ stateNumber, printedWeightText: match[1], printedWeight });
    count++;
  }
  const expression = body.replace(termPattern(), '#').trim();
  if (!count || !/^#(?:\s*\+\s*#)*\s*\+?$/.test(expression)) fail('INVALID_PSI_TERMS');
  const trailingPlus = expression.endsWith('+');
  if (trailingPlus && !allowTrailingPlus) fail('INVALID_PSI_TERMS');
  return trailingPlus;
}

// Read scalar printed records only. Missing sparse terms stay unknown; no solver runs.
export async function inspectQeProjwfcPrinted(sourceText, binding, selection, signal) {
  if (typeof sourceText !== 'string' || sourceText.length > 8 * 1024 * 1024 || new TextEncoder().encode(sourceText).byteLength > 8 * 1024 * 1024 || /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/u.test(sourceText)) fail('RESOURCE_LIMIT');
  abortIfNeeded(signal);
  if (!binding) fail('BINDING_REQUIRED');
  if (!selection) fail('STALE_SELECTION');
  const encoded = bindingJSON(binding);
  binding = JSON.parse(encoded);
  inspectJson(selection);
  selection = JSON.parse(JSON.stringify(selection));
  if (!Array.isArray(binding.siteOrder) || binding.siteOrder.length < 1 || binding.siteOrder.length > 100000 ||
      !Array.isArray(binding.cellRows) || binding.cellRows.length !== 3 || !['angstrom', 'bohr'].includes(binding.cellUnit) ||
      !['fractional', 'cartesian'].includes(binding.positionMode) || !Array.isArray(binding.positions) ||
      binding.positions.length !== binding.siteOrder.length || !digestPattern.test(binding.parentInputSHA256 || '') ||
      !digestPattern.test(binding.pseudopotentialSHA256 || '') ||
      (binding.siteElements !== undefined && (!Array.isArray(binding.siteElements) || binding.siteElements.length !== binding.siteOrder.length || binding.siteElements.some(x => typeof x !== 'string' || !/^[A-Z][a-z]?$/.test(x)))) ||
      binding.siteOrder.some(x => typeof x !== 'string' || !x.trim()) ||
      new Set(binding.siteOrder).size !== binding.siteOrder.length ||
      binding.cellRows.some(row => !Array.isArray(row) || row.length !== 3 || row.some(x => !Number.isFinite(x))) ||
      binding.positions.some(row => !Array.isArray(row) || row.length !== 3 || row.some(x => !Number.isFinite(x)))) fail('BINDING_REQUIRED');
  const [sourceSHA256, bindingSHA256] = await Promise.all([hash(sourceText), hash(encoded)]);
  abortIfNeeded(signal);
  if (!selection || selection.spin !== 'scalar' || selection.sourceSHA256 !== sourceSHA256 || selection.bindingSHA256 !== bindingSHA256 ||
      !Number.isSafeInteger(selection.kIndex) || selection.kIndex < 0 || !Number.isSafeInteger(selection.bandNumber) || selection.bandNumber < 1 ||
      !Number.isSafeInteger(selection.stateNumber) || selection.stateNumber < 1) fail('STALE_SELECTION');

  const states = new Map(), points = [];
  const lines = sourceText.split(/\r?\n/);
  const stateRe = /^\s*state\s*#\s*(\d+)\s*:\s*atom\s*(\d+)\s*\(([^)]*)\)\s*,?\s*wfc\s*(\d+)\s*\(l\s*=\s*(\d+)\s+m\s*=\s*(-?\d+)\)\s*$/i;
  const kRe = new RegExp(`^\\s*k\\s*=\\s*(${number})\\s+(${number})\\s+(${number})\\s*$`, 'i');
  const bandRe = new RegExp(`^\\s*=+\\s*e\\(\\s*(\\d+)\\s*\\)\\s*=\\s*(${number})\\s*eV\\s*=+\\s*$`, 'i');
  const normRe = new RegExp(`^\\s*\\|psi\\|\\^2\\s*=\\s*(${number})\\s*$`, 'i');
  let current = null, band = null, psiOpen = false;
  for (let i = 0; i < lines.length; i++) {
    if ((i & 255) === 0) { abortIfNeeded(signal); await new Promise(resolve => setTimeout(resolve, 0)); }
    const line = lines[i], trimmed = line.trim();
    if (/\b(?:m_j|j\s*=|spinor|spin\s+up|spin\s+down|up\s+spin|down\s+spin)\b/i.test(line)) fail('UNSUPPORTED_SPINOR');
    if (psiOpen) {
      const norm = line.match(normRe);
      if (norm) {
        if (band.awaitingContinuation) fail('INCOMPLETE_RECORD');
        band.normText = norm[1]; band.norm = Number(norm[1]);
        if (!Number.isFinite(band.norm) || band.norm < 0 || band.norm > 1) fail('INVALID_NORM');
        psiOpen = false; continue;
      }
      if (!trimmed) continue;
      if (/^\s*(?:state\s*#|k\s*=|=+\s*e\s*\()/i.test(line) || /^\s*\|psi\|\^2\s*=/.test(line)) fail('INCOMPLETE_RECORD');
      band.awaitingContinuation = parseTerms(trimmed, band, states); continue;
    }
    if (!trimmed) continue;
    const sm = line.match(stateRe);
    if (sm) {
      const [stateNumber, atomIndex, wfcIndex, l, m] = [sm[1], sm[2], sm[4], sm[5], sm[6]].map(Number);
      const printedElement = sm[3].trim();
      if (!Number.isSafeInteger(stateNumber) || !Number.isSafeInteger(atomIndex) || !Number.isSafeInteger(wfcIndex) || !Number.isSafeInteger(l) || !Number.isSafeInteger(m) ||
          stateNumber < 1 || states.has(stateNumber) || atomIndex < 1 || atomIndex > binding.siteOrder.length || wfcIndex < 1 || l < 0 || !/^[A-Z][a-z]?$/.test(printedElement)) fail('AMBIGUOUS_STATE_MAP');
      const expectedElement = binding.siteElements?.[atomIndex - 1];
      if (expectedElement && expectedElement !== printedElement) fail('INCOMPATIBLE_STATE_MAP');
      states.set(stateNumber, { stateNumber, atomIndex, wfcIndex, l, m, printedElement, elementBindingVerified: Boolean(expectedElement), siteId: binding.siteOrder[atomIndex - 1] });
      continue;
    }
    if (/^\s*state\s*#/i.test(line)) fail('AMBIGUOUS_STATE_MAP');
    const km = line.match(kRe);
    if (km) {
      const kRaw = km.slice(1).map(Number);
      if (kRaw.some(value => !Number.isFinite(value))) fail('INVALID_K_POINT');
      current = { kRaw, bands: [] }; points.push(current); band = null; continue;
    }
    if (/^\s*k\s*=/i.test(line)) fail('INVALID_K_POINT');
    const bm = line.match(bandRe);
    if (bm) {
      if (!current) fail('BAND_WITHOUT_K');
      const bandIndex = Number(bm[1]);
      if (!bandIndex || current.bands.some(row => row.bandIndex === bandIndex)) fail('DUPLICATE_BAND');
      band = { bandIndex, energyEV: Number(bm[2]), terms: null, norm: undefined }; current.bands.push(band); continue;
    }
    if (/^\s*=+\s*e\s*\(/i.test(line)) fail('INVALID_BAND');
    if (/^\s*psi\s*=/i.test(line)) {
      if (!band || band.terms) fail('DUPLICATE_PSI');
      band.terms = []; band.awaitingContinuation = parseTerms(line.slice(line.indexOf('=') + 1).trim(), band, states, true); psiOpen = true; continue;
    }
    if (/^\s*\|psi\|\^2\s*=/i.test(line)) fail('DUPLICATE_OR_UNBOUND_NORM');
    // Lines in the printed-record grammar cannot carry unnoticed axis or record tails.
    if (/\b(?:state\s*#|psi\s*=|\|psi\||\bk\s*=|e\s*\()|\b(?:atom|wfc)\s*\d/i.test(line)) fail('MALFORMED_RECORD');
  }
  abortIfNeeded(signal);
  if (!states.size) fail('NO_SCALAR_STATES');
  if (psiOpen || !points.length || points.some(point => !point.bands.length || point.bands.some(row => !row.terms || row.norm === undefined || !Number.isFinite(row.energyEV)))) fail('INCOMPLETE_RECORD');
  const point = points[selection.kIndex], chosen = point?.bands.find(row => row.bandIndex === selection.bandNumber), state = states.get(selection.stateNumber);
  if (!chosen || !state) fail('STALE_SELECTION');
  const term = chosen.terms.find(row => row.stateNumber === selection.stateNumber) || null;
  return Object.freeze({ schema: 'qe-projwfc-printed-review@1', sourceSHA256, sourceBytes: new TextEncoder().encode(sourceText).byteLength,
    bindingSHA256, format: 'documented scalar printed state/psi records', spin: 'caller-declared scalar; no spinor interpretation',
    sourceVerified: false, rightsVerified: false, physicalQualification: false,
    cell: { rows: binding.cellRows, unit: binding.cellUnit }, positions: { mode: binding.positionMode, ordered: binding.positions }, siteOrder: binding.siteOrder,
    parentInputSHA256: binding.parentInputSHA256, pseudopotentialSHA256: binding.pseudopotentialSHA256,
    projectorDefinition: binding.projectorDefinition || 'unresolved; retain QE state/wfc/l/m only', kConvention: 'raw printed coordinates; convention not inferred',
    occurrence: { kIndex: selection.kIndex, kRaw: point.kRaw, bandNumber: chosen.bandIndex, energyEV: chosen.energyEV,
      stateNumber: state.stateNumber, state,
      printedWeight: term?.printedWeight ?? null, printedWeightText: term?.printedWeightText ?? null,
      printedNorm: chosen.norm, printedNormText: chosen.normText,
      projectionStatus: term ? 'printed-rounded-term' : 'unknown-omitted-sparse-term' },
    scope: 'Read-only supplied scalar output. Printed weights are rounded, are not renormalized, and omitted terms are unknown, not zero.' });
}
