import { boundedFetch, boundedJson, queryText } from './http.mjs';
import { resolveQuery, sameFormula } from './query.mjs';

const origin = 'https://www.crystallography.net';
const source = 'cod';
const license = 'COD is documented as open access; cite the database and the original record publication, and verify record-level rights before republication.';

export async function search(query, { signal, fetchImpl } = {}) {
  const intent = typeof query === 'object' && query?.intent ? query : resolveQuery(query);
  const term = queryText(intent.text);
  if (intent.intent === 'identifier' && /^\d{5,9}$/u.test(term)) return [{ id: term, source, title: `COD ${term}`, format: 'cif', sourceUrl: `${origin}/cod/${term}.cif`, metadata: { codId: term }, license }];
  if (intent.intent === 'identifier' || intent.intent === 'phase') return [];
  const url = new URL(`${origin}/cod/result`);
  url.searchParams.set('text', term);
  url.searchParams.set('format', 'json');
  const json = await boundedJson(url.href, { source, allowedOrigins: [origin], signal, fetchImpl, maxBytes: 1_000_000 });
  const entries = Array.isArray(json) ? json : Array.isArray(json?.data) ? json.data : Array.isArray(json?.results) ? json.results : [];
  return entries.slice(0, 100).flatMap((entry) => {
    const id = String(entry.file ?? entry.id ?? entry.codid ?? '');
    if (!/^\d{5,9}$/u.test(id)) return [];
    const title = entry.common_name || entry.name || entry.formula || `COD ${id}`;
    const formula = entry.formula || entry.chemical_formula_sum || null;
    if (intent.intent === 'formula' && !sameFormula(formula, intent.formula)) return [];
    if (intent.intent === 'name' && ![entry.common_name, entry.name, entry.title].some((name) => typeof name === 'string' && name.trim().toLocaleLowerCase('en-US') === intent.normalized)) return [];
    return [{ id, source, title, format: 'cif',
      sourceUrl: `${origin}/cod/${id}.cif`, metadata: entry, license }];
  }).slice(0, 20);
}

export async function load(id, { signal, fetchImpl } = {}) {
  const codId = String(id);
  if (!/^\d{5,9}$/u.test(codId)) throw new TypeError('COD ID must contain 5–9 digits');
  const url = `${origin}/cod/${codId}.cif`;
  const { data } = await boundedFetch(url, { source, allowedOrigins: [origin], signal, fetchImpl, maxBytes: 8 * 1024 * 1024 });
  if (!/(?:_atom_site_|_atom_site\.)/iu.test(data) || !/_cell_length_/iu.test(data)) {
    throw new Error(`COD: entry ${codId} did not contain CIF atomic coordinates and cell parameters`);
  }
  return { id: codId, source, title: `Crystallography Open Database ${codId}`, format: 'cif', data,
    metadata: { codId, coordinateUnits: 'CIF-defined; cell lengths in angstroms', geometryType: 'Deposited crystal structure; fractional sites interpreted using the CIF unit cell', retrievedAt: new Date().toISOString() }, sourceUrl: url, license };
}
