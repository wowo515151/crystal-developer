import { createOptimadeClient, optimadeProviders } from '../../../dataviewer/clients/optimade.mjs';
import { boundedJson, DataSourceError } from '../../../dataviewer/clients/http.mjs';
import { parseFormula, sameFormula } from '../../../dataviewer/clients/query.mjs';
import { validateCell } from '../../../dataviewer/crystal/lattice.mjs';

const provider = optimadeProviders['optimade-cod'];
const client = createOptimadeClient(provider);
const origin = new URL(provider.base).origin;
const validId = id => typeof id === 'string' && /^[1-9]\d{6}$/u.test(id);
const fields = ['chemical_formula_descriptive', 'chemical_formula_reduced', 'nsites', 'lattice_vectors',
  'dimension_types', 'nperiodic_dimensions', 'cartesian_site_positions', 'species_at_sites', 'species', 'last_modified'];
let nextStart = 0, blockedUntil = 0, gate = Promise.resolve();

function providerDelay(headers, now) {
  const retry = headers?.get('retry-after')?.trim();
  const reset = (headers?.get('ratelimit-reset') ?? headers?.get('x-ratelimit-reset'))?.trim();
  const ceiling = Number.MAX_SAFE_INTEGER - now;
  const bounded = value => Number.isFinite(value) ? Math.max(0, Math.min(ceiling, value)) : ceiling;
  if (retry) {
    if (/^\d+$/u.test(retry)) return bounded(Number(retry) * 1000);
    const date = Date.parse(retry);
    if (Number.isFinite(date)) return bounded(date - now);
  }
  if (reset && /^\d+(?:\.\d+)?$/u.test(reset)) {
    const value = Number(reset);
    return bounded(value >= 1_000_000_000 ? value * 1000 - now : value * 1000);
  }
  return 0;
}

function pacedFetch(fetchImpl = globalThis.fetch) {
  return async (url, init) => {
    const ready = gate.then(async () => {
      const wait = Math.max(0, nextStart - Date.now());
      if (wait) await new Promise((resolve, reject) => {
        if (init.signal?.aborted) { reject(init.signal.reason); return; }
        const abort = () => { clearTimeout(timer); reject(init.signal.reason); };
        const timer = setTimeout(() => { init.signal?.removeEventListener('abort', abort); resolve(); }, wait);
        init.signal?.addEventListener('abort', abort, { once: true });
      });
      if (init.signal?.aborted) throw init.signal.reason;
      if (Date.now() < blockedUntil) throw new DataSourceError('optimade-cod', 'provider backoff is active',
        { kind: 'rate-limit', retryAfterMs: blockedUntil - Date.now() });
      nextStart = Date.now() + 500;
    });
    gate = ready.catch(() => {});
    await ready;
    if (typeof fetchImpl !== 'function') throw new DataSourceError('optimade-cod', 'Fetch API unavailable', { kind: 'unavailable' });
    const response = await fetchImpl(url, init);
    if (response.status === 429 || response.status === 503) {
      const now = Date.now(), delay = providerDelay(response.headers, now);
      blockedUntil = Math.max(blockedUntil, now + Math.max(1000, delay));
    }
    return response;
  };
}

/** Exact reduced-formula search through the maintained COD OPTIMADE client. */
export async function searchCodCrystals(text, { signal, fetchImpl } = {}) {
  const formula = parseFormula(text);
  if (!formula) throw new TypeError('Enter an exact chemical formula such as MgO.');
  const rows = await client.search({ intent: 'formula', text: formula.canonical, formula }, { signal, fetchImpl: pacedFetch(fetchImpl) });
  return rows.filter(row => row.source === provider.id && validId(row.id)
    && sameFormula(row.metadata.reducedFormula ?? row.metadata.chemicalFormula, formula));
}

/** Read the selected source record without converting or reconstructing coordinates. */
export async function inspectCodCrystal(id, expectedFormula, { signal, fetchImpl } = {}) {
  const formula = parseFormula(expectedFormula);
  if (!validId(id) || !formula) throw new TypeError('A selected COD ID and exact formula are required.');
  const url = new URL(provider.base + '/v1/structures/' + id);
  url.searchParams.set('response_fields', fields.join(','));
  const json = await boundedJson(url.href, {
    source: provider.id, allowedOrigins: [origin], signal, fetchImpl: pacedFetch(fetchImpl), maxBytes: 1_000_000,
  });
  const item = json?.data, attr = item?.attributes;
  if (item?.type !== 'structures' || item.id !== id || !attr
    || !sameFormula(attr.chemical_formula_reduced ?? attr.chemical_formula_descriptive, formula)) {
    throw new DataSourceError(provider.id, 'returned structure ID or formula did not match the selection', { kind: 'invalid-response' });
  }
  if (attr.nsites != null && (!Number.isSafeInteger(attr.nsites) || attr.nsites < 0 || attr.nsites > 2000)) {
    throw new DataSourceError(provider.id, 'site count exceeds the inspection bound', { kind: 'response-too-large' });
  }
  for (const key of ['cartesian_site_positions', 'fractional_site_positions', 'species_at_sites', 'species']) {
    if (Array.isArray(attr[key]) && attr[key].length > 2000) {
      throw new DataSourceError(provider.id, 'site data exceeds the inspection bound', { kind: 'response-too-large' });
    }
  }
  const sourceFields = {};
  for (const key of [...fields, 'fractional_site_positions']) sourceFields[key] = attr[key] ?? null;
  const references = item.relationships?.references?.data;
  return {
    id, source: provider.id, sourceUrl: 'https://www.crystallography.net/cod/' + id + '.html',
    retrievalUrl: url.href, retrievedAt: new Date().toISOString(),
    apiVersion: typeof json.meta?.api_version === 'string' ? json.meta.api_version.slice(0, 80) : null,
    sourceFields, referenceIds: Array.isArray(references) ? references.slice(0, 30)
      .filter(ref => typeof ref?.id === 'string').map(ref => ref.id.slice(0, 80)) : null,
    units: 'OPTIMADE lattice and Cartesian positions: angstrom; fractional positions, if supplied, are cell fractions.',
    license: 'COD dedicates its data and database to CC0; acknowledge the original structural-data authors.',
    rightsUrl: 'https://crystallography.net/cod/index.php',
    identityCheck: 'Returned COD ID and reduced formula match the selected record.',
  };
}

/** Inspect eligibility for a fully periodic, ordered geometry handoff.
 * This is a selection decision only. It establishes no phase or property identity.
 */
export function assessCodPeriodicSelection(record, selection) {
  const reasons = [];
  const fields = record?.sourceFields;
  const id = selection?.id;
  const formula = typeof selection?.formula === 'string' ? parseFormula(selection.formula) : null;
  if (!validId(id) || !formula || record?.id !== id || record?.source !== provider.id
    || record?.sourceUrl !== 'https://www.crystallography.net/cod/' + id + '.html'
    || !fields || !sameFormula(fields.chemical_formula_reduced ?? fields.chemical_formula_descriptive, formula)) {
    return { eligible: false, reasons: ['SELECTION_IDENTITY_UNRESOLVED'], geometry: null };
  }
  if (!Array.isArray(fields.dimension_types) || fields.dimension_types.length !== 3
    || fields.dimension_types.some(value => value !== 1) || fields.nperiodic_dimensions !== 3) {
    reasons.push('THREE_DIMENSIONAL_PERIODICITY_UNCONFIRMED');
  }
  const cell = fields.lattice_vectors;
  const vector = value => Array.isArray(value) && value.length === 3 && value.every(Number.isFinite);
  if (!Array.isArray(cell) || cell.length !== 3 || !cell.every(vector)) reasons.push('CELL_UNAVAILABLE');
  else {
    try {
      const validated = validateCell(cell);
      const scale = validated.lengths.reduce((product, length) => product * length, 1);
      if (!Number.isFinite(scale) || !validated.angles.every(Number.isFinite) || scale === 0
        || validated.volume <= 1e-10 * scale) reasons.push('CELL_SINGULAR_OR_ILL_CONDITIONED');
    } catch { reasons.push('CELL_SINGULAR_OR_ILL_CONDITIONED'); }
  }
  const count = fields.nsites;
  const fractional = fields.fractional_site_positions;
  const cartesian = fields.cartesian_site_positions;
  const coordinates = Array.isArray(fractional) ? fractional : cartesian;
  const coordinateKind = Array.isArray(fractional) ? 'fractional' : 'cartesian-angstrom';
  if (!Number.isSafeInteger(count) || count < 1 || count > 2000 || !Array.isArray(coordinates)
    || coordinates.length !== count || !coordinates.every(vector)) reasons.push('SITE_COORDINATES_UNRESOLVED');
  const names = fields.species_at_sites, species = fields.species;
  if (!Array.isArray(names) || names.length !== count || !Array.isArray(species)
    || species.length > 2000 || new Set(species.map(item => item?.name)).size !== species.length
    || !names.every(name => {
      const item = species.find(entry => entry?.name === name);
      return item && Array.isArray(item.chemical_symbols) && item.chemical_symbols.length === 1
        && /^[A-Z][a-z]?$/.test(item.chemical_symbols[0]) && Array.isArray(item.concentration)
        && item.concentration.length === 1 && item.concentration[0] === 1;
    })) reasons.push('ORDERED_FULL_OCCUPANCY_UNCONFIRMED');
  else {
    // Parse a compact count formula, since a site list can exceed the formula parser's bound.
    const counts = new Map();
    for (const name of names) {
      const element = species.find(item => item.name === name).chemical_symbols[0];
      counts.set(element, (counts.get(element) ?? 0) + 1);
    }
    const compact = [...counts].map(([element, amount]) => element + amount).join('');
    if (!sameFormula(compact, formula)) reasons.push('SITE_COMPOSITION_DIFFERS_FROM_SELECTION');
  }
  if (reasons.length) return { eligible: false, reasons, geometry: null };
  return { eligible: true, reasons: [], geometry: structuredClone({
    id, sourceUrl: record.sourceUrl, retrievalUrl: record.retrievalUrl, retrievedAt: record.retrievedAt,
    apiVersion: record.apiVersion, referenceIds: record.referenceIds, license: record.license,
    rightsUrl: record.rightsUrl, rightsStatus: 'provider-declared-review-required',
    formula: fields.chemical_formula_reduced ?? fields.chemical_formula_descriptive,
    latticeVectorsAngstrom: cell, coordinateKind, coordinates,
    elements: names.map(name => species.find(item => item.name === name).chemical_symbols[0]),
    dimensionTypes: fields.dimension_types,
  }) };
}

/** Explicit ID selection is required after search. No automatic first-match selection. */
export async function selectCodPeriodicGeometry(selection, options = {}) {
  if (!validId(selection?.id) || typeof selection?.formula !== 'string' || !parseFormula(selection.formula)) {
    throw new TypeError('A selected COD ID and exact formula are required.');
  }
  const record = await inspectCodCrystal(selection.id, selection.formula, options);
  return { record, decision: assessCodPeriodicSelection(record, selection) };
}
