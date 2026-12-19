import { createOptimadeClient, optimadeProviders } from '../../../dataviewer/clients/optimade.mjs';
import { boundedJson, DataSourceError } from '../../../dataviewer/clients/http.mjs';
import { parseFormula, sameFormula } from '../../../dataviewer/clients/query.mjs';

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
