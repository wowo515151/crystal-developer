import { boundedFetch, boundedJson, queryText } from './http.mjs';
import { resolveQuery } from './query.mjs';

const searchOrigin = 'https://search.rcsb.org';
const fileOrigin = 'https://files.rcsb.org';
const dataOrigin = 'https://data.rcsb.org';
const source = 'rcsb-pdb';
const license = 'PDB archive data are distributed under the wwPDB data usage policy; review the linked policy for attribution and reuse terms.';

export async function search(query, { signal, fetchImpl } = {}) {
  const intent = typeof query === 'object' && query?.intent ? query : resolveQuery(query);
  const term = queryText(intent.text);
  if (intent.intent === 'identifier' && intent.recordId && /^[A-Za-z0-9]{4}$/u.test(term)) {
    const id = intent.recordId;
    return [{ id, source, title: `RCSB PDB ${id}`, format: 'cif', sourceUrl: `${fileOrigin}/download/${id}.cif`, metadata: { entryId: id }, license }];
  }
  // RCSB full-text searches target macromolecular records. Keep this opt-in so
  // a molecule name does not silently become a protein text search.
  if (intent.intent !== 'broad-text') return [];
  const body = {
    query: { type: 'terminal', service: 'full_text', parameters: { value: term } },
    return_type: 'entry',
    request_options: { paginate: { start: 0, rows: 20 }, results_content_type: ['experimental'] },
  };
  const json = await boundedJson(`${searchOrigin}/rcsbsearch/v2/query`, {
    source, allowedOrigins: [searchOrigin], signal, fetchImpl, maxBytes: 512_000,
    method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json' }, body: JSON.stringify(body),
  });
  return (json?.result_set ?? []).slice(0, 20).map((hit) => {
    const id = String(hit.identifier ?? '').toUpperCase();
    return { id, source, title: `RCSB PDB ${id}`, format: 'cif',
      sourceUrl: `${fileOrigin}/download/${encodeURIComponent(id)}.cif`, metadata: { score: hit.score }, license };
  }).filter((hit) => /^[A-Z0-9_]{4,16}$/u.test(hit.id));
}

export async function load(id, { signal, fetchImpl, format = 'cif' } = {}) {
  const entry = String(id).trim().toUpperCase();
  if (!/^[A-Z0-9]{4,16}$/u.test(entry)) throw new TypeError('RCSB entry ID must be 4–16 letters or digits');
  if (format !== 'cif' && format !== 'pdb') throw new TypeError('RCSB format must be cif or pdb');
  const url = `${fileOrigin}/download/${entry}.${format}`;
  const { data } = await boundedFetch(url, { source, allowedOrigins: [fileOrigin], signal, fetchImpl, maxBytes: 16 * 1024 * 1024 });
  if (!data.trim()) throw new Error(`RCSB PDB: entry ${entry} returned empty coordinates`);
  return { id: entry, source, title: `RCSB PDB ${entry}`, format, data,
    metadata: { entryId: entry, metadataApi: `${dataOrigin}/rest/v1/core/entry/${entry}`, geometryType: 'Deposited coordinate model; viewer does not expand biological assemblies', coordinateUnits: 'angstrom', retrievedAt: new Date().toISOString() }, sourceUrl: url, license };
}
