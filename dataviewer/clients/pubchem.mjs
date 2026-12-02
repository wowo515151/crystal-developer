import { boundedFetch, boundedJson, queryText } from './http.mjs';

const origin = 'https://pubchem.ncbi.nlm.nih.gov';
const source = 'pubchem';
const license = 'PubChem data are public domain in the United States; individual third-party annotations may have separate terms.';

export async function search(query, { signal, fetchImpl } = {}) {
  const term = queryText(query);
  if (/^\d{1,10}$/u.test(term)) return [{ id: term, source, title: `PubChem CID ${term}`, format: 'sdf', sourceUrl: `${origin}/compound/${term}`, metadata: { cid: term }, license }];
  const url = `${origin}/rest/pug/compound/name/${encodeURIComponent(term)}/cids/JSON`;
  const json = await boundedJson(url, { source, allowedOrigins: [origin], signal, fetchImpl, maxBytes: 512_000 });
  const cids = json?.IdentifierList?.CID;
  if (!Array.isArray(cids)) return [];
  return cids.slice(0, 20).filter((cid) => /^\d{1,10}$/u.test(String(cid))).map((cid) => ({
    id: String(cid), source, title: `${term} (CID ${cid})`, format: 'sdf',
    sourceUrl: `${origin}/compound/${encodeURIComponent(String(cid))}`,
    metadata: { cid: String(cid), query: term }, license,
  }));
}

export async function load(id, { signal, fetchImpl } = {}) {
  if (!/^\d{1,10}$/u.test(String(id))) throw new TypeError('PubChem CID must be a positive integer');
  const cid = String(id);
  const url = `${origin}/rest/pug/compound/cid/${cid}/SDF?record_type=3d`;
  const { data } = await boundedFetch(url, { source, allowedOrigins: [origin], signal, fetchImpl, maxBytes: 4 * 1024 * 1024, headers: { Accept: 'chemical/x-mdl-sdfile' } });
  if (!data.trim() || /\bPUGREST\.NotFound\b/u.test(data)) throw new Error(`PubChem: no 3D SDF record for CID ${cid}`);
  return { id: cid, source, title: `PubChem CID ${cid}`, format: 'sdf', data, metadata: { cid, geometryType: 'PubChem3D computed conformer', coordinateUnits: 'angstrom', retrievedAt: new Date().toISOString() }, sourceUrl: url, license };
}
