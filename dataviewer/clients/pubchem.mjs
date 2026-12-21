import { boundedBytes, boundedFetch, boundedJson, DataSourceError, queryText } from './http.mjs';
import { resolveQuery, sameMolecularFormula } from './query.mjs';
import { pacedPubChemFetch } from './pubchem-pacing.mjs';

const origin = 'https://pubchem.ncbi.nlm.nih.gov';
const source = 'pubchem';
const license = 'PubChem data are public domain in the United States; individual third-party annotations may have separate terms.';

export async function search(query, { signal, fetchImpl: suppliedFetch } = {}) {
  const fetchImpl = pacedPubChemFetch(suppliedFetch);
  const intent = typeof query === 'object' && query?.intent ? query : resolveQuery(query);
  const term = queryText(intent.text);
  if (intent.intent === 'identifier' && /^\d{1,10}$/u.test(term)) return [{ id: term, source, title: `PubChem CID ${term}`, format: 'sdf', sourceUrl: `${origin}/compound/${term}`, metadata: { cid: term }, license }];
  if (intent.intent === 'identifier' || intent.intent === 'phase') return [];
  const namespace = intent.intent === 'formula' ? 'fastformula' : 'name';
  const lookup = intent.intent === 'formula' ? intent.formula.molecularFormula : term;
  const url = `${origin}/rest/pug/compound/${namespace}/${encodeURIComponent(lookup)}/cids/JSON`;
  const json = await boundedJson(url, { source, allowedOrigins: [origin], signal, fetchImpl, maxBytes: 512_000 });
  const cids = json?.IdentifierList?.CID;
  if (!Array.isArray(cids)) return [];
  const valid = cids.slice(0, 50).filter((cid) => /^\d{1,10}$/u.test(String(cid)));
  if (!valid.length) return [];
  const propertyUrl = `${origin}/rest/pug/compound/cid/${valid.join(',')}/property/Title,IUPACName,MolecularFormula/JSON`;
  let propertyJson = null;
  try { propertyJson = await boundedJson(propertyUrl, { source, allowedOrigins: [origin], signal, fetchImpl, maxBytes: 512_000 }); }
  catch (error) { if (signal?.aborted || intent.intent !== 'name' || error?.kind === 'rate-limit' || error?.retryAfterMs != null) throw error; }
  const properties = new Map((propertyJson?.PropertyTable?.Properties ?? []).map((item) => [String(item.CID), item]));
  return valid.flatMap((cid) => {
    const property = properties.get(String(cid));
    // PubChem's name endpoint is itself a compound-name lookup. If its optional
    // property enrichment is unavailable, preserve only that genuine CID hit.
    if (!property && intent.intent === 'name') return [{ id: String(cid), source, title: `PubChem CID ${cid}`, format: 'sdf', sourceUrl: `${origin}/compound/${encodeURIComponent(String(cid))}`, metadata: { cid: String(cid), matchedBy: 'PubChem name lookup' }, license }];
    if (!property || (intent.intent === 'formula' && !sameMolecularFormula(property.MolecularFormula, intent.formula))) return [];
    const title = typeof property.Title === 'string' && property.Title ? property.Title : typeof property.IUPACName === 'string' ? property.IUPACName : `PubChem CID ${cid}`;
    return [{
    id: String(cid), source, title, format: 'sdf',
    sourceUrl: `${origin}/compound/${encodeURIComponent(String(cid))}`,
    metadata: { cid: String(cid), title: property.Title ?? null, iupacName: property.IUPACName ?? null, formula: property.MolecularFormula ?? null,
      ...(intent.intent === 'name' ? { matchedBy: 'PubChem name lookup' } : {}) }, license,
  }];
  }).slice(0, 20);
}

export async function load(id, { signal, fetchImpl: suppliedFetch, exactText = false, onAttempt } = {}) {
  const fetchImpl = pacedPubChemFetch(suppliedFetch);
  if (!/^\d{1,10}$/u.test(String(id))) throw new TypeError('PubChem CID must be a positive integer');
  const cid = String(id);
  const baseUrl = `${origin}/rest/pug/compound/cid/${cid}/SDF`;
  const url = `${baseUrl}?record_type=3d`;
  async function sdfText(address) {
    const options = { source, allowedOrigins: [origin], signal, fetchImpl, maxBytes: exactText ? 65536 : 4 * 1024 * 1024,
      headers: { Accept: 'chemical/x-mdl-sdfile' } };
    if (!exactText) return (await boundedFetch(address, options)).data;
    try {
      const { data } = await boundedBytes(address, options);
      let text;
      try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data); }
      catch { throw new DataSourceError(source, 'SDF is not valid UTF-8', { kind: 'invalid-response' }); }
      onAttempt?.({ url: address, recordedAt: new Date().toISOString(), outcome: 'response-received', text });
      return text;
    } catch (error) {
      onAttempt?.({ url: address, recordedAt: new Date().toISOString(), outcome: error?.kind ?? 'provider-error' });
      throw error;
    }
  }
  let data, missing3d = null;
  try { data = await sdfText(url); }
  catch (error) {
    if (!(error instanceof DataSourceError) || error.status !== 404 || error.kind === 'rate-limit' || error.retryAfterMs != null) throw error;
    // A 404 on the 3D endpoint is ambiguous until the same CID's 2D record is
    // confirmed below. Never try another representation after throttling,
    // network failures, or other provider errors.
    missing3d = error;
  }
  if (data != null && (!data.trim() || /\bPUGREST\.NotFound\b/u.test(data))) {
    missing3d = new DataSourceError(source, `3D conformer unavailable for CID ${cid}; PubChem returned no 3D SDF record`, { kind: 'missing-conformer' });
  }
  if (missing3d) {
    const twoDUrl = `${baseUrl}?record_type=2d`;
    let twoD;
    try { twoD = await sdfText(twoDUrl); }
    catch (error) {
      if (error instanceof DataSourceError && error.status === 404) {
        throw new DataSourceError(source, `3D conformer unavailable for CID ${cid} (HTTP 404), and PubChem has no retrievable 2D SDF record`, { status: 404, kind: 'missing-conformer', cause: error });
      }
      throw error;
    }
    if (!twoD.trim() || /\bPUGREST\.(?:NotFound|BadRequest)\b/u.test(twoD)) {
      throw new DataSourceError(source, `3D conformer unavailable for CID ${cid}, and PubChem returned no usable 2D SDF record`, { kind: 'missing-conformer', cause: missing3d });
    }
    return { id: cid, source, title: `PubChem CID ${cid}`, format: 'sdf', data: twoD,
      metadata: { cid, geometryType: 'PubChem 2D structure depiction', geometryDimension: 2,
        coordinateUnits: '2D depiction coordinates; not physical 3D distances', retrievedAt: new Date().toISOString(), retrievalUrl: twoDUrl },
      sourceUrl: `${origin}/compound/${encodeURIComponent(cid)}`, license };
  }
  if (!data.trim() || /\bPUGREST\.(?:NotFound|BadRequest)\b/u.test(data)) throw new Error(`PubChem: no 3D SDF record for CID ${cid}`);
  return { id: cid, source, title: `PubChem CID ${cid}`, format: 'sdf', data,
    metadata: { cid, geometryType: 'PubChem3D computed conformer', geometryDimension: 3, coordinateUnits: 'angstrom', retrievedAt: new Date().toISOString(), retrievalUrl: url },
    sourceUrl: `${origin}/compound/${encodeURIComponent(cid)}`, license };
}

/** Exact UTF-8 provider property text for one CID. No graph interpretation. */
export async function loadIdentityProperties(id, { signal, fetchImpl: suppliedFetch } = {}) {
  const fetchImpl = pacedPubChemFetch(suppliedFetch);
  if (!/^[1-9]\d{0,9}$/u.test(String(id))) throw new TypeError('PubChem CID must be a positive integer');
  const cid = String(id);
  const url = `${origin}/rest/pug/compound/cid/${cid}/property/SMILES,ConnectivitySMILES,InChIKey,MolecularFormula,Charge/JSON`;
  const { data } = await boundedBytes(url, { source, allowedOrigins: [origin], signal, fetchImpl,
    maxBytes: 32768, expectedMediaType: 'application/json', headers: { Accept: 'application/json' } });
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(data); }
  catch { throw new DataSourceError(source, 'Property response is not valid UTF-8', { kind: 'invalid-response' }); }
  return { cid, source, url, retrievedAt: new Date().toISOString(), text };
}
