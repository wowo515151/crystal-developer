import { inspectJson } from '../../contracts/src/json.ts';
import { canonical, freeze } from '../../imports/src/json.ts';
import { sha256Text } from './sha256.ts';

export const pubchemIdentityFormat = 'pubchem-chemical-identity-capture@1';
const origin = 'https://pubchem.ncbi.nlm.nih.gov';
const fields = 'SMILES,ConnectivitySMILES,InChIKey,MolecularFormula,Charge';
export const pubchemIdentityPropertyUrl = (cid: string) =>
  `${origin}/rest/pug/compound/cid/${cid}/property/${fields}/JSON`;
export const pubchemIdentitySdfUrl = (cid: string, dimension = 3) =>
  `${origin}/rest/pug/compound/cid/${cid}/SDF?record_type=${dimension}d`;
const cidPattern = /^[1-9]\d{0,9}$/;
const hashPattern = /^[a-f0-9]{64}$/;
const limitations = Object.freeze({
  association: 'same-provider-CID-only',
  atomMap: 'not-validated', hydrogen: 'not-reconciled', charge: 'not-reconciled',
  stereo: 'not-reconciled', normalization: 'not-reconciled',
  scientificAdmission: false, redistributionRights: 'unassessed-item-specific'
});
function check(value: unknown): asserts value {
  if (!value) throw Object.assign(new Error('Invalid PubChem identity evidence.'), { code: 'VALIDATION_FAILED' });
}
function exact(value: any, keys: string[]) {
  check(value && typeof value === 'object' && !Array.isArray(value) &&
    Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key)));
}
function timestamp(value: unknown) {
  return typeof value === 'string' && Number.isFinite(Date.parse(value)) && new Date(value).toISOString() === value;
}
export function validatePubChemIdentityCids(raw: unknown): string[] {
  inspectJson(raw, { maxBytes: 512, maxDepth: 2, maxNodes: 20, maxArrayLength: 16 });
  check(Array.isArray(raw) && raw.length >= 1 && raw.length <= 16 &&
    raw.every(cid => typeof cid === 'string' && cidPattern.test(cid)) && new Set(raw).size === raw.length);
  return [...raw] as string[];
}
export function sdfCidCheck(text: string, cid: string) {
  if (!/^M  END\s*$/mu.test(text) || (text.match(/^\$\$\$\$\s*$/gmu) ?? []).length !== 1) return 'invalid-record';
  const ids = [...text.matchAll(/^>[^\r\n]*<PUBCHEM_COMPOUND_CID>[^\r\n]*\r?\n([^\r\n]*)/gmu)];
  if (!ids.length) return text.includes('<PUBCHEM_COMPOUND_CID>') ? 'invalid-record' : 'missing';
  return ids.length === 1 && ids[0][1].trim() === cid ? 'matched' : 'mismatch';
}
export function propertyProjection(text: string, cid: string) {
  let value: any;
  try { value = JSON.parse(text); } catch { return { cidCheck: 'invalid-record', properties: null }; }
  const rows = value?.PropertyTable?.Properties;
  if (!Array.isArray(rows) || rows.length !== 1 || !rows[0] || typeof rows[0] !== 'object')
    return { cidCheck: 'invalid-record', properties: null };
  const row = rows[0];
  if (String(row.CID) !== cid || !['number','string'].includes(typeof row.CID))
    return { cidCheck: 'mismatch', properties: null };
  const string = (v: unknown) => typeof v === 'string' && v.length > 0 && v.length <= 8192 ? v : null;
  return { cidCheck: 'matched', properties: {
    cid, SMILES: string(row.SMILES), ConnectivitySMILES: string(row.ConnectivitySMILES),
    InChIKey: string(row.InChIKey), MolecularFormula: string(row.MolecularFormula),
    Charge: Number.isSafeInteger(row.Charge) && Math.abs(row.Charge) <= 1000 ? row.Charge as number : null
  } };
}
const reasons = new Set(['cancelled','not-attempted','not-found','missing-conformer','rate-limit','access-denied',
  'authentication','timeout','network','temporarily-unavailable','invalid-response','capture-limit','provider-error']);
function unavailable(value: any, url: string) {
  exact(value, ['status','reason','requestUrl','recordedAt']);
  check(value.status === 'unavailable' && reasons.has(value.reason) && value.requestUrl === url && timestamp(value.recordedAt));
}
/** Verify retained provider text and its declared associations. No chemical parsing or authority. */
export async function inspectPubChemIdentityCapture(raw: unknown) {
  inspectJson(raw, { maxBytes: 524288, maxDepth: 16, maxNodes: 4096, maxArrayLength: 32, maxProperties: 64 });
  const value = raw as any;
  exact(value, ['format','cids','records','limitations']);
  check(value.format === pubchemIdentityFormat && canonical(value.limitations) === canonical(limitations));
  const cids = validatePubChemIdentityCids(value.cids);
  check(Array.isArray(value.records) && value.records.length === cids.length);
  for (const [index, record] of value.records.entries()) {
    exact(record, ['cid','sdf','sdfAttempts','properties']);
    const cid = cids[index]; check(record.cid === cid);
    check(Array.isArray(record.sdfAttempts) && record.sdfAttempts.length <= 2);
    check(record.sdfAttempts.filter((attempt: any) => attempt?.selected === true).length === (record.sdf?.status === 'captured' ? 1 : 0));
    for (const [attemptIndex, attempt] of record.sdfAttempts.entries()) {
      exact(attempt, ['url','recordedAt','outcome','sha256','rawText','selected']);
      check(attempt.url === pubchemIdentitySdfUrl(cid, attemptIndex === 0 ? 3 : 2) && timestamp(attempt.recordedAt) &&
        (attempt.outcome === 'response-received' || reasons.has(attempt.outcome)) && typeof attempt.selected === 'boolean');
      if (attempt.outcome === 'response-received') {
        const text = attempt.selected ? (record.sdf?.legacyCapture?.sdf ?? record.sdf?.rawText) : attempt.rawText;
        check(typeof text === 'string' && new TextEncoder().encode(text).length <= 65536 &&
          await sha256Text(text) === attempt.sha256 && (!attempt.selected || attempt.rawText === null &&
            record.sdf?.sha256 === attempt.sha256 && record.sdf?.url === attempt.url));
      } else check(attempt.sha256 === null && attempt.rawText === null && !attempt.selected);
    }
    const sdf = record.sdf;
    if (sdf?.status === 'unavailable') unavailable(sdf, pubchemIdentitySdfUrl(cid));
    else {
      exact(sdf, ['status','url','retrievedAt','sha256','dimension','cidCheck','legacyCapture','rawText']);
      check(sdf.status === 'captured' && [2,3].includes(sdf.dimension) &&
        sdf.url === pubchemIdentitySdfUrl(cid, sdf.dimension) && timestamp(sdf.retrievedAt) && hashPattern.test(sdf.sha256));
      const legacy = sdf.legacyCapture;
      const text = legacy ? legacy.sdf : sdf.rawText;
      check(typeof text === 'string' && new TextEncoder().encode(text).length <= 65536 &&
        await sha256Text(text) === sdf.sha256 && sdfCidCheck(text, cid) === sdf.cidCheck);
      if (['matched','missing'].includes(sdf.cidCheck)) {
        exact(legacy, ['cid','sourceUrl','retrievalUrl','retrievedAt','rights','representation','dimension','identityCheck','sdf','sha256']);
        check(sdf.rawText === null && legacy.cid === cid && legacy.sourceUrl === origin + '/compound/' + cid &&
          legacy.retrievalUrl === sdf.url && legacy.retrievedAt === sdf.retrievedAt && legacy.dimension === sdf.dimension &&
          legacy.sha256 === sdf.sha256 && typeof legacy.rights === 'string' && legacy.rights.length <= 512 &&
          legacy.representation === 'PubChem SDF text returned by maintained client' &&
          legacy.identityCheck === (sdf.cidCheck === 'matched' ? 'Embedded CID matches the requested CID.' :
            'Requested CID endpoint only; embedded CID unavailable.'));
        check(new TextEncoder().encode(JSON.stringify(legacy)).length <= 65536);
      } else check(legacy === null && sdf.rawText === text);
    }
    const properties = record.properties;
    if (properties?.status === 'unavailable') unavailable(properties, pubchemIdentityPropertyUrl(cid));
    else {
      exact(properties, ['status','url','retrievedAt','sha256','rawText','cidCheck','properties']);
      check(properties.status === 'captured' && properties.url === pubchemIdentityPropertyUrl(cid) &&
        timestamp(properties.retrievedAt) && typeof properties.rawText === 'string' &&
        new TextEncoder().encode(properties.rawText).length <= 32768 &&
        await sha256Text(properties.rawText) === properties.sha256 &&
        canonical(propertyProjection(properties.rawText, cid)) === canonical({ cidCheck: properties.cidCheck, properties: properties.properties }));
    }
  }
  return freeze({ status: 'integrity-checked-untrusted' as const, authority: 'none' as const,
    executed: false as const, capture: JSON.parse(JSON.stringify(value)) });
}
export function pubchemIdentityLimitations() { return limitations; }
export function pubchemIdentityFailure(error: any, signal?: AbortSignal) {
  if (signal?.aborted || error?.kind === 'aborted') return 'cancelled';
  if (error?.kind === 'response-too-large') return 'capture-limit';
  if (error?.kind === 'temporarily-unavailable') return 'temporarily-unavailable';
  return reasons.has(error?.kind) ? error.kind as string : 'provider-error';
}
