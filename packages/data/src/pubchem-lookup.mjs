import * as pubchem from '../../../dataviewer/clients/pubchem.mjs';
import { resolveQuery } from '../../../dataviewer/clients/query.mjs';
import { boundedBytes, DataSourceError } from '../../../dataviewer/clients/http.mjs';
import { pacedPubChemFetch } from '../../../dataviewer/clients/pubchem-pacing.mjs';

const validCid = value => typeof value === 'string' && /^[1-9]\d{0,9}$/u.test(value);
const license = 'PubChem aggregates contributed data. Check the individual source terms before reuse.';
function requestOptions(options) { return { signal: options.signal, fetchImpl: options.fetchImpl }; }

/** Explicit, bounded lookup. The maintained client performs all provider requests. */
export async function searchPubChemMolecules(text, options = {}) {
  if (typeof text !== 'string' || /[\\/\u0000-\u001f\u007f?#%]/u.test(text) || ['.', '..'].includes(text.trim())) {
    throw new TypeError('Use a compound name, molecular formula or positive numeric CID.');
  }
  let query = resolveQuery(text);
  if (query.intent === 'identifier') {
    const cid = query.numericId ?? query.recordId;
    if (validCid(cid)) query = resolveQuery(cid);
  }
  if (!['name', 'formula', 'identifier'].includes(query.intent)
    || (query.intent === 'identifier' && !validCid(query.numericId))
    || (query.intent === 'name' && /^(?:(?:id|cid|pubchem)\s*:|[+-]?\d+(?:$|[.\sA-Za-z_]))/iu.test(query.text))) {
    throw new TypeError('Use a compound name, molecular formula or positive numeric CID.');
  }
  const results = await pubchem.search(query, requestOptions(options));
  return results.filter(row => row.source === 'pubchem' && validCid(row.id)).slice(0, 20);
}

/** Retrieve only the selected CID; SDF remains inert text. No coordinate inference. */
export async function loadPubChemMolecule(cid, options = {}) {
  if (!validCid(cid)) throw new TypeError('A positive numeric PubChem CID is required.');
  const result = await pubchem.load(cid, requestOptions(options));
  const sdf = result.data;
  if (result.id !== cid || result.source !== 'pubchem' || typeof sdf !== 'string'
    || !/^M  END\s*$/mu.test(sdf) || (sdf.match(/^\$\$\$\$\s*$/gmu) ?? []).length !== 1) {
    throw new Error('PubChem did not return one complete SDF record for the selected CID.');
  }
  const headers = [...sdf.matchAll(/^>[^\r\n]*<PUBCHEM_COMPOUND_CID>[^\r\n]*\r?\n([^\r\n]*)/gmu)];
  if (headers.length > 1 || (headers.length && headers[0][1].trim() !== cid)
    || (sdf.includes('<PUBCHEM_COMPOUND_CID>') && !headers.length)) {
    throw new Error('The returned SDF CID does not match the selected record.');
  }
  return { ...result, sourceUrl: 'https://pubchem.ncbi.nlm.nih.gov/compound/' + cid, license,
    identityCheck: headers.length ? 'Embedded CID matches the requested CID.' : 'Requested CID endpoint only; embedded CID unavailable.' };
}

// Companion capture uses the same pacing and bounded client. Keep the legacy
// molecule loader and its capture schema unchanged.
export async function loadPubChemIdentitySdf(cid, options = {}) {
  if (!validCid(cid)) throw new TypeError('A positive numeric PubChem CID is required.');
  return pubchem.load(cid, { ...requestOptions(options), exactText: true, onAttempt: options.onAttempt });
}
export async function loadPubChemIdentityProperties(cid, options = {}) {
  if (!validCid(cid)) throw new TypeError('A positive numeric PubChem CID is required.');
  return pubchem.loadIdentityProperties(cid, requestOptions(options));
}

/** Retrieve a provider-rendered 2D PNG for exactly one selected CID. */
export async function loadPubChemDepiction(cid, options = {}) {
  if (!validCid(cid)) throw new TypeError('A positive numeric PubChem CID is required.');
  const origin = 'https://pubchem.ncbi.nlm.nih.gov';
  const url = origin + '/rest/pug/compound/cid/' + cid + '/PNG?record_type=2d&image_size=300x300';
  const { data } = await boundedBytes(url, {
    source: 'pubchem', allowedOrigins: [origin], signal: options.signal, fetchImpl: pacedPubChemFetch(options.fetchImpl),
    maxBytes: 512_000, expectedMediaType: 'image/png', headers: { Accept: 'image/png' },
  });
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (data.length < 33 || !signature.every((byte, index) => data[index] === byte)
    || data[8] !== 0 || data[9] !== 0 || data[10] !== 0 || data[11] !== 13
    || String.fromCharCode(...data.subarray(12, 16)) !== 'IHDR') {
    throw new DataSourceError('pubchem', 'invalid PNG header', { kind: 'invalid-response' });
  }
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const width = view.getUint32(16), height = view.getUint32(20);
  if (!width || !height || width > 300 || height > 300) {
    throw new DataSourceError('pubchem', 'PNG dimensions exceed the requested bounds', { kind: 'invalid-response' });
  }
  return {
    cid, data, width, height, mediaType: 'image/png', sourceUrl: origin + '/compound/' + cid,
    retrievalUrl: url, retrievedAt: new Date().toISOString(), license,
    identityCheck: 'Requested CID endpoint only; PNG does not independently establish CID identity.',
  };
}
