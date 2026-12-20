import { loadPubChemIdentitySdf, loadPubChemIdentityProperties } from '../../../apps/web/owned-workbench/pubchem-lookup.mjs';
import { sha256Text } from './sha256.ts';
import { inspectPubChemIdentityCapture, propertyProjection, pubchemIdentityFailure, pubchemIdentityFormat,
  pubchemIdentityLimitations, pubchemIdentityPropertyUrl, pubchemIdentitySdfUrl, sdfCidCheck,
  validatePubChemIdentityCids } from './pubchem-identity.ts';

const rights = 'PubChem aggregates contributed data. Check the individual source terms before reuse.';
const now = () => new Date().toISOString();
const unavailable = (requestUrl: string, reason: string) => ({ status: 'unavailable', reason, requestUrl, recordedAt: now() });
const stopReasons = new Set(['cancelled','rate-limit','access-denied','authentication','timeout','network','temporarily-unavailable','provider-error']);
/** Explicit bounded data retrieval. The maintained client owns all requests and pacing. */
export async function acquirePubChemIdentityCapture(raw: unknown, options: { signal?: AbortSignal; fetchImpl?: typeof fetch } = {}) {
  const cids = validatePubChemIdentityCids(raw), records: any[] = [];
  let stopped = false;
  const fail = (url: string, error: unknown) => {
    const reason = pubchemIdentityFailure(error, options.signal);
    if (stopReasons.has(reason)) stopped = true;
    return unavailable(url, reason);
  };
  const skip = (url: string) => unavailable(url, options.signal?.aborted ? 'cancelled' : 'not-attempted');
  for (const cid of cids) {
    let sdf: any, properties: any;
    const attempts: any[] = [];
    if (stopped || options.signal?.aborted) sdf = skip(pubchemIdentitySdfUrl(cid));
    else try {
      const result = await loadPubChemIdentitySdf(cid, { ...options, onAttempt: (attempt: any) => attempts.push(attempt) });
      const text = result.data, dimension = result.metadata.geometryDimension;
      if (result.id !== cid || result.source !== 'pubchem' || typeof text !== 'string' ||
        ![2,3].includes(dimension) || result.metadata.retrievalUrl !== pubchemIdentitySdfUrl(cid, dimension))
        throw Object.assign(Error(), { kind: 'invalid-response' });
      const cidCheck = sdfCidCheck(text, cid), sha256 = await sha256Text(text);
      const legacyCapture = ['matched','missing'].includes(cidCheck) ? {
        cid, sourceUrl: result.sourceUrl, retrievalUrl: result.metadata.retrievalUrl,
        retrievedAt: result.metadata.retrievedAt, rights, representation: 'PubChem SDF text returned by maintained client',
        dimension, identityCheck: cidCheck === 'matched' ? 'Embedded CID matches the requested CID.' :
          'Requested CID endpoint only; embedded CID unavailable.', sdf: text, sha256
      } : null;
      if (legacyCapture && new TextEncoder().encode(JSON.stringify(legacyCapture)).length > 65536)
        throw Object.assign(Error(), { kind: 'capture-limit' });
      sdf = { status: 'captured', url: result.metadata.retrievalUrl, retrievedAt: result.metadata.retrievedAt,
        sha256, dimension, cidCheck, legacyCapture, rawText: legacyCapture ? null : text };
    } catch (error) { sdf = fail(pubchemIdentitySdfUrl(cid), error); }
    const sdfAttempts = await Promise.all(attempts.map(async attempt => {
      const received = attempt.outcome === 'response-received';
      const selected = received && sdf.status === 'captured' &&
        attempt.text === (sdf.legacyCapture?.sdf ?? sdf.rawText) && attempt.url === sdf.url;
      return { url: attempt.url, recordedAt: attempt.recordedAt,
        outcome: received ? 'response-received' : pubchemIdentityFailure({ kind: attempt.outcome }, options.signal),
        sha256: received ? await sha256Text(attempt.text) : null, rawText: received && !selected ? attempt.text : null, selected };
    }));
    if (stopped || options.signal?.aborted) properties = skip(pubchemIdentityPropertyUrl(cid));
    else try {
      const result = await loadPubChemIdentityProperties(cid, options);
      if (result.cid !== cid || result.source !== 'pubchem' || result.url !== pubchemIdentityPropertyUrl(cid))
        throw Object.assign(Error(), { kind: 'invalid-response' });
      properties = { status: 'captured', url: result.url, retrievedAt: result.retrievedAt, rawText: result.text,
        sha256: await sha256Text(result.text), ...propertyProjection(result.text, cid) };
    } catch (error) { properties = fail(pubchemIdentityPropertyUrl(cid), error); }
    const record = { cid, sdf, sdfAttempts, properties };
    // Leave space for the remaining unavailable rows and the outer envelope.
    if (new TextEncoder().encode(JSON.stringify([...records, record])).length > 500000) {
      if (sdf.status === 'captured') {
        sdf = unavailable(pubchemIdentitySdfUrl(cid), 'capture-limit');
        for (const attempt of sdfAttempts) if (attempt.selected) {
          attempt.selected = false; attempt.sha256 = null; attempt.rawText = null; attempt.outcome = 'capture-limit';
        }
      }
      // Preserve attempt outcomes and digests only when their response text fits.
      for (const attempt of sdfAttempts) if (attempt.rawText !== null) {
        attempt.rawText = null; attempt.sha256 = null; attempt.outcome = 'capture-limit';
      }
      if (properties.status === 'captured') properties = unavailable(pubchemIdentityPropertyUrl(cid), 'capture-limit');
    }
    records.push({ cid, sdf, sdfAttempts, properties });
  }
  const capture = { format: pubchemIdentityFormat, cids, records, limitations: pubchemIdentityLimitations() };
  await inspectPubChemIdentityCapture(capture);
  return capture;
}
