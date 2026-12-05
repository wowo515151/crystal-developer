/**
 * Owner-bound in-isolate leases for work that may outlive its request context.
 * Expiration aborts the owner and evicts only its token after a small grace;
 * a late finally block can never release a newer owner's slot.
 */
const leaseSignalGuards = new WeakMap();

function leaseAbortError() { return new DOMException('The bounded source operation was aborted or expired.', 'AbortError'); }

export function createExpiringLeasePool({ limit, deadlineMs, cleanupGraceMs, now = Date.now, schedule = setTimeout, cancel = clearTimeout }) {
  if (!Number.isSafeInteger(limit) || limit < 1 || !Number.isFinite(deadlineMs) || deadlineMs < 1
    || !Number.isFinite(cleanupGraceMs) || cleanupGraceMs < 0) throw new TypeError('Invalid lease pool bounds.');
  const owners = new Map();
  const clearTimer = timer => { if (timer !== null && timer !== undefined) cancel(timer); };
  const remove = lease => {
    if (owners.get(lease.token) !== lease) return false;
    owners.delete(lease.token);
    clearTimer(lease.deadlineTimer);
    clearTimer(lease.cleanupTimer);
    lease.deadlineTimer = null;
    lease.cleanupTimer = null;
    return true;
  };
  const abortAndScheduleCleanup = lease => {
    if (owners.get(lease.token) !== lease) return;
    if (!lease.controller.signal.aborted) lease.controller.abort();
    clearTimer(lease.deadlineTimer);
    lease.deadlineTimer = null;
    if (lease.cleanupTimer !== null) return;
    lease.cleanupAt = Math.min(now(), lease.deadlineAt) + cleanupGraceMs;
    if (cleanupGraceMs === 0) remove(lease);
    else lease.cleanupTimer = schedule(() => remove(lease), Math.max(0, lease.cleanupAt - now()));
  };
  const sweep = () => {
    const time = now();
    for (const lease of owners.values()) {
      if (lease.deadlineAt <= time) abortAndScheduleCleanup(lease);
      if (lease.cleanupAt !== null && lease.cleanupAt <= time) remove(lease);
    }
  };
  return Object.freeze({
    acquire() {
      sweep();
      if (owners.size >= limit) return null;
      const lease = { token: Symbol('lease-owner'), controller: new AbortController(), deadlineAt: now() + deadlineMs,
        cleanupAt: null, deadlineTimer: null, cleanupTimer: null };
      owners.set(lease.token, lease);
      lease.deadlineTimer = schedule(() => abortAndScheduleCleanup(lease), deadlineMs);
      const assertActive = () => {
        if (owners.get(lease.token) !== lease) throw leaseAbortError();
        if (now() >= lease.deadlineAt) {
          abortAndScheduleCleanup(lease);
          throw leaseAbortError();
        }
        if (lease.controller.signal.aborted) throw lease.controller.signal.reason || leaseAbortError();
      };
      leaseSignalGuards.set(lease.controller.signal, assertActive);
      return Object.freeze({
        signal: lease.controller.signal,
        assertActive,
        abort: () => { if (owners.get(lease.token) === lease) abortAndScheduleCleanup(lease); },
        release: () => remove(lease),
        token: lease.token,
      });
    },
    get activeCount() { sweep(); return owners.size; },
  });
}

export function assertLeaseSignalActive(signal) {
  if (!signal) return;
  const guard = leaseSignalGuards.get(signal);
  if (guard) guard();
  if (signal.aborted) throw signal.reason || leaseAbortError();
}

const API_BASE = 'https://iochem-bd.bsc.es/browse/server/api';
const API_PATH = '/browse/server/api';
const COLLECTION_QUERY = 'dc.relation.ispartof:10.19061/iochem-bd-6-3';
const COLLECTION_DOI = '10.19061/iochem-bd-6-3';
const DEFAULT_ALLOWED_ORIGINS = Object.freeze([
  'https://wowo515151.github.io',
  'https://crystal-molecular-data-20261204.just-mule-4855.chatgpt.site',
]);
const UUID_RE = /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/iu;
const MAX_SEARCH_BYTES = 1_000_000;
const MAX_ITEM_BYTES = 1_000_000;
const MAX_OUTPUT_BYTES = 4 * 1024 * 1024;
const MAX_DENSITY_BYTES = 12 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 12_000;
const MAX_CONCURRENT_UPSTREAM = 4;
const REQUEST_CLEANUP_GRACE_MS = 2_000;
const MAX_FILE_TRANSFER_MS = REQUEST_TIMEOUT_MS * 4;
const FILE_TRANSFER_CLEANUP_GRACE_MS = 2_000;
const RATE_WINDOW_MS = 60_000;
const RATE_REQUESTS_PER_WINDOW = 48;
const rateBuckets = new Map();
const upstreamLeases = createExpiringLeasePool({ limit: MAX_CONCURRENT_UPSTREAM, deadlineMs: REQUEST_TIMEOUT_MS, cleanupGraceMs: REQUEST_CLEANUP_GRACE_MS });
const fileTransferLeases = createExpiringLeasePool({ limit: 1, deadlineMs: MAX_FILE_TRANSFER_MS, cleanupGraceMs: FILE_TRANSFER_CLEANUP_GRACE_MS });

class InputError extends Error {}

function json(body, status = 200, headers = {}) {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...headers } });
}

function responseHeaders(origin) {
  const headers = {
    'cache-control': 'no-store',
    'x-content-type-options': 'nosniff',
    'vary': 'Origin',
  };
  if (origin) {
    headers['access-control-allow-origin'] = origin;
    headers['access-control-allow-methods'] = 'GET, OPTIONS';
    headers['access-control-allow-headers'] = 'Content-Type';
    headers['access-control-max-age'] = '600';
    headers['access-control-expose-headers'] = [
      'X-Iochem-Item-Id', 'X-Iochem-Entry-Uuid', 'X-Iochem-Field-Key', 'X-Iochem-File-Name',
      'X-Iochem-File-Sha256', 'X-Iochem-Provider-Checksum', 'X-Iochem-Provider-Checksum-Algorithm',
      'X-Iochem-Provider-Checksum-Verified', 'X-Iochem-License', 'X-Iochem-Source-Url', 'X-Iochem-Metadata-Url', 'X-Iochem-Content-Type',
    ].join(', ');
  }
  return headers;
}

function normalizedOrigin(value) {
  if (typeof value !== 'string' || value.length > 256) return null;
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:' || url.origin !== value || url.username || url.password) return null;
    return url.origin;
  } catch { return null; }
}

function metaValue(metadata, key) {
  const value = metadata?.[key];
  const raw = Array.isArray(value) ? value.map(item => typeof item === 'string' ? item : item?.value).find(item => typeof item === 'string' && item.trim()) || ''
    : typeof value === 'string' ? value.trim() : value && typeof value === 'object' && typeof value.value === 'string' ? value.value.trim() : '';
  if (key === 'cml.formula.generic' && /^[A-Za-z0-9\s]+$/u.test(raw)) return raw.replace(/\s+/gu, '');
  return raw;
}

function itemObject(value) {
  return value?._embedded?.indexableObject || value?._embedded?.item || value;
}

function collectionRelation(metadata) {
  const value = metaValue(metadata, 'dc.relation.ispartof');
  return value.split(/[\s,;]+/u).some(part => part.replace(/^https?:\/\/doi\.org\//iu, '').replace(/^doi:/iu, '').toLowerCase() === COLLECTION_DOI);
}

function itemLicense(metadata) {
  const rights = metaValue(metadata, 'dc.rights');
  const rightsUrl = metaValue(metadata, 'dc.rights.uri');
  const supplied = [rights, rightsUrl].filter(Boolean);
  const allowed = value => /(?:\bcc\s*by\b|creative\s*commons\s*attribution|creativecommons\.org\/licenses\/by\/4\.0)/iu.test(value)
    && !/(?:\bby-nc\b|\bby-nd\b|\bby-sa\b|\bby-nc-nd\b|\bby-nc-sa\b)/iu.test(value);
  if (supplied.some(value => !allowed(value))) {
    const error = new Error('The item states rights that are outside the verified CC BY 4.0 collection scope.');
    error.status = 422; throw error;
  }
  return rights || rightsUrl || 'CC BY 4.0 · PubChemDFT collection default; no item-level rights override supplied';
}

function safeItemUuid(value) {
  const id = String(value || '');
  if (!UUID_RE.test(id)) throw new InputError('A valid ioChem-BD item UUID is required.');
  return id.toLowerCase();
}

function exactApiUrl(path) {
  if (typeof path !== 'string' || !path.startsWith(`${API_PATH}/`) || path.startsWith('//') || path.includes('\\')) throw new Error('The source API returned an unsafe link.');
  const url = new URL(path, API_BASE);
  if (url.origin !== new URL(API_BASE).origin || !url.pathname.startsWith(`${API_PATH}/`)) throw new Error('The source API link left the approved ioChem-BD endpoint.');
  return url;
}

async function readBounded(response, limit) {
  if (!response.ok) {
    await response.body?.cancel?.();
    const error = new Error(`ioChem-BD returned HTTP ${response.status}.`);
    error.status = response.status;
    throw error;
  }
  const length = Number(response.headers.get('content-length'));
  if (Number.isFinite(length) && length > limit) {
    await response.body?.cancel?.();
    throw new Error(`ioChem-BD response exceeds the ${limit.toLocaleString()} byte limit.`);
  }
  if (!response.body?.getReader) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    if (bytes.byteLength > limit) throw new Error(`ioChem-BD response exceeds the ${limit.toLocaleString()} byte limit.`);
    return bytes;
  }
  const reader = response.body.getReader(); const chunks = []; let total = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > limit) { await reader.cancel(); throw new Error(`ioChem-BD response exceeds the ${limit.toLocaleString()} byte limit.`); }
      chunks.push(value);
    }
  } finally { reader.releaseLock?.(); }
  const bytes = new Uint8Array(total); let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return bytes;
}

async function upstream(path, limit, { accept = 'application/hal+json', signal } = {}) {
  assertLeaseSignalActive(signal);
  const url = path instanceof URL ? path : exactApiUrl(path);
  const lease = upstreamLeases.acquire();
  if (!lease) {
    const error = new Error('The ioChem-BD service is busy; retry after the current bounded requests finish.');
    error.status = 503;
    throw error;
  }
  const abort = () => lease.abort();
  if (signal?.aborted) lease.abort();
  else signal?.addEventListener('abort', abort, { once: true });
  try {
    assertLeaseSignalActive(signal);
    lease.assertActive();
    const response = await fetch(url, { method: 'GET', headers: { accept }, redirect: 'manual', signal: lease.signal });
    try { assertLeaseSignalActive(signal); lease.assertActive(); }
    catch (error) { await response.body?.cancel?.(); throw error; }
    if (response.status >= 300 && response.status < 400) {
      await response.body?.cancel?.();
      const location = response.headers.get('location');
      if (!location) throw new Error('ioChem-BD returned an unbound redirect.');
      const target = new URL(location, url);
      if (target.origin !== new URL(API_BASE).origin || !target.pathname.startsWith(`${API_PATH}/`)) throw new Error('ioChem-BD redirect left the approved public API.');
      const redirectError = new Error('The ioChem-BD API returned a redirect; resolve the item through its documented API identifier first.');
      redirectError.status = response.status;
      throw redirectError;
    }
    const bytes = await readBounded(response, limit);
    assertLeaseSignalActive(signal);
    lease.assertActive();
    return { response, bytes };
  } finally {
    lease.release(); signal?.removeEventListener('abort', abort);
  }
}

function rateLimited(request) {
  const now = Date.now();
  const key = String(request.headers.get('cf-connecting-ip') || 'unidentified-client').slice(0, 80);
  let bucket = rateBuckets.get(key);
  if (!bucket || now - bucket.start >= RATE_WINDOW_MS) bucket = { start: now, count: 0 };
  bucket.count++;
  rateBuckets.set(key, bucket);
  if (rateBuckets.size > 256) {
    for (const [id, item] of rateBuckets) if (now - item.start >= RATE_WINDOW_MS) rateBuckets.delete(id);
    while (rateBuckets.size > 256) rateBuckets.delete(rateBuckets.keys().next().value);
  }
  return bucket.count > RATE_REQUESTS_PER_WINDOW;
}

async function jsonFrom(path, limit = MAX_ITEM_BYTES, options = {}) {
  const { response, bytes } = await upstream(path, limit, options);
  const contentType = response.headers.get('content-type') || '';
  if (!/application\/(?:hal\+json|json)(?:;|$)/iu.test(contentType)) throw new Error('ioChem-BD returned an unexpected metadata content type.');
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new Error('ioChem-BD returned invalid JSON metadata.'); }
}

function searchQuery(value) {
  const query = String(value || '').trim().normalize('NFC');
  if (!query || query.length > 80 || !/^[\p{L}\p{M}\p{N} .'-]+$/u.test(query) || !/[\p{L}\p{N}]/u.test(query)) {
    throw new InputError('Enter a formula or short molecule name using letters, numbers, spaces, apostrophes, periods, or hyphens.');
  }
  return query;
}

function parseSearch(search) {
  const root = search?._embedded?.searchResult || search;
  const rows = root?._embedded?.objects;
  if (!Array.isArray(rows)) throw new Error('ioChem-BD search response has no result list.');
  return rows.slice(0, 20).flatMap(row => {
    const item = itemObject(row);
    const id = String(item?.uuid || item?.id || '');
    if (!UUID_RE.test(id)) return [];
    const metadata = item?.metadata || {};
    if (!collectionRelation(metadata)) return [];
    let license;
    try { license = itemLicense(metadata); } catch { return []; }
    const formula = metaValue(metadata, 'cml.formula.generic');
    const handle = String(item?.handle || '');
    return [{ id: id.toLowerCase(), source: 'iochem-bd-molecular-electronics', title: metaValue(metadata, 'dc.title') || `ioChem-BD item ${String(item?.name || id).slice(0, 40)}`,
      format: 'xyz', sourceUrl: handle ? `https://iochem-bd.bsc.es/browse/handle/${handle.split('/').map(encodeURIComponent).join('/')}` : `https://iochem-bd.bsc.es/browse/item/${id}`,
      license,
      metadata: { provider: 'ioChem-BD PubChemDFT', itemId: String(item?.name || ''), entryUuid: id, handle: handle || null,
        formula: formula || undefined, resultMetadataMayBePartial: !formula,
        sourceMolecularOrbitalsFlag: metaValue(metadata, 'cml.hasmolecularorbitals') || null,
        calculationType: metaValue(metadata, 'cml.calculationtype') || undefined } }];
  });
}

async function getItem(uuid, signal) {
  const item = itemObject(await jsonFrom(`${API_PATH}/core/items/${uuid}`, MAX_ITEM_BYTES, { signal }));
  if (String(item?.uuid || item?.id || '').toLowerCase() !== uuid) throw new Error('ioChem-BD item identity does not match the requested record.');
  if (item?.withdrawn === true || item?.inArchive === false) throw new Error('This ioChem-BD item is not a published public record.');
  if (!/^\d{6,12}$/u.test(String(item?.name || '')) || !collectionRelation(item?.metadata || {})) {
    const error = new Error('The selected record is not a published item in the verified PubChemDFT collection.');
    error.status = 422; throw error;
  }
  item.resolvedLicense = itemLicense(item.metadata || {});
  return item;
}

async function bundleBitstreams(uuid, signal) {
  const bundlesResponse = await jsonFrom(`${API_PATH}/core/items/${uuid}/bundles`, MAX_ITEM_BYTES, { signal });
  const bundles = bundlesResponse?._embedded?.bundles;
  if (!Array.isArray(bundles)) throw new Error('ioChem-BD item bundle list is missing.');
  const original = bundles.find(bundle => String(bundle?.name || '').toUpperCase() === 'ORIGINAL');
  if (!original) throw new Error('The selected ioChem-BD item has no ORIGINAL source-file bundle.');
  const originalUuid = String(original?.uuid || original?.id || '');
  if (!UUID_RE.test(originalUuid)) throw new Error('The ioChem-BD ORIGINAL bundle identity is invalid.');
  const bitstreamPath = original?._links?.bitstreams?.href;
  if (typeof bitstreamPath !== 'string') throw new Error('The ioChem-BD ORIGINAL bundle has no bitstream link.');
  const bitstreamUrl = new URL(bitstreamPath, API_BASE);
  if (bitstreamUrl.origin !== new URL(API_BASE).origin
    || bitstreamUrl.pathname !== `${API_PATH}/core/bundles/${originalUuid}/bitstreams`) throw new Error('The ORIGINAL bitstream link is outside the exact selected bundle.');
  const bitstreamsResponse = await jsonFrom(bitstreamUrl, MAX_ITEM_BYTES, { signal });
  const rows = bitstreamsResponse?._embedded?.bitstreams;
  if (!Array.isArray(rows)) throw new Error('The ioChem-BD ORIGINAL source file list is missing.');
  return rows;
}

function fieldsFor(item, bitstreams) {
  const itemName = String(item.name || '');
  if (!/^\d{6,12}$/u.test(itemName)) throw new Error('The selected item is outside the published PubChemDFT naming convention.');
  const exact = (name) => bitstreams.find(bitstream => String(bitstream?.name || '') === name);
  const output = exact(`${itemName}.out.gz`);
  const density = exact(`${itemName}-Density.cube.gz`);
  const fields = [];
  const makeField = (kind, bitstream, maxBytes) => {
    if (!bitstream) return;
    const bytes = Number(bitstream.sizeBytes ?? bitstream.size);
    if (!Number.isSafeInteger(bytes) || bytes < 1 || bytes > maxBytes) return;
    const contentHref = bitstream?._links?.content?.href;
    const bitstreamUuid = String(bitstream?.uuid || bitstream?.id || '');
    if (!UUID_RE.test(bitstreamUuid)) throw new Error('An ioChem-BD source bitstream identity is invalid.');
    const url = new URL(contentHref || `${API_PATH}/core/bitstreams/${bitstreamUuid}/content`, API_BASE);
    if (url.origin !== new URL(API_BASE).origin || url.pathname !== `${API_PATH}/core/bitstreams/${bitstreamUuid}/content`) throw new Error('An ioChem-BD bitstream content link left the exact selected source file.');
    const checksumObject = bitstream.checkSum || bitstream.checksum;
    const checksum = typeof checksumObject === 'string' ? checksumObject : String(checksumObject?.value || checksumObject?.checksum || '');
    const checksumAlgorithm = String(checksumObject?.checkSumAlgorithm || checksumObject?.checksumAlgorithm || bitstream.checkSumAlgorithm || bitstream.checksumAlgorithm || bitstream.checksumAlgorithmName || '');
    fields.push({ key: kind, label: kind === 'gaussian-output' ? 'Gaussian output source file (MO content is checked on selection)' : 'Source density grid',
      name: String(bitstream.name), bytes, checksum, checksumAlgorithm,
      bitstreamId: bitstreamUuid, contentPath: url.pathname, maxBytes });
  };
  makeField('gaussian-output', output, MAX_OUTPUT_BYTES);
  makeField('density-cube', density, MAX_DENSITY_BYTES);
  return fields;
}

async function metadataFor(uuid, signal) {
  const item = await getItem(uuid, signal);
  const bitstreams = await bundleBitstreams(uuid, signal);
  const fields = fieldsFor(item, bitstreams);
  const metadata = item.metadata || {};
  const handle = String(metaValue(metadata, 'dc.identifier.uri')).match(/100\/\d+/u)?.[0] || '';
  return { schema: 'crystal-developer.iochem-item.v1', provider: 'ioChem-BD PubChemDFT', itemId: String(item.name), entryUuid: uuid,
    title: metaValue(metadata, 'dc.title') || `ioChem-BD item ${String(item.name)}`, handle,
    formula: metaValue(metadata, 'cml.formula.generic'), method: metaValue(metadata, 'cml.method'), basis: metaValue(metadata, 'cml.basisset'),
    program: metaValue(metadata, 'cml.program.name'), charge: metaValue(metadata, 'cml.charge'), multiplicity: metaValue(metadata, 'cml.multiplicity'),
    calculationType: metaValue(metadata, 'cml.calculationtype'), hasMolecularOrbitals: metaValue(metadata, 'cml.hasmolecularorbitals'),
    license: item.resolvedLicense || itemLicense(metadata), rightsUrl: metaValue(metadata, 'dc.rights.uri'),
    sourceUrl: handle ? `https://iochem-bd.bsc.es/browse/handle/${handle}` : `https://iochem-bd.bsc.es/browse/item/${uuid}`,
    metadataUrl: `https://iochem-bd.bsc.es${API_PATH}/core/items/${uuid}`, fields };
}

async function contentFor(uuid, fieldKey, signal, corsHeaders) {
  assertLeaseSignalActive(signal);
  const lease = fileTransferLeases.acquire();
  if (!lease) {
    const error = new Error('Another bounded ioChem-BD source file is being checked; retry after it completes.');
    error.status = 503;
    throw error;
  }
  const abort = () => lease.abort();
  if (signal?.aborted) lease.abort();
  else signal?.addEventListener('abort', abort, { once: true });
  try {
  assertLeaseSignalActive(signal);
  lease.assertActive();
  const metadata = await metadataFor(uuid, lease.signal);
  lease.assertActive();
  const field = metadata.fields.find(item => item.key === fieldKey);
  if (!field) throw new Error('The selected field is not available in this exact source record.');
  const { response, bytes } = await upstream(field.contentPath, field.maxBytes, { accept: 'application/octet-stream, application/gzip;q=0.9, */*;q=0.8', signal: lease.signal });
  lease.assertActive();
  if (bytes.byteLength !== field.bytes) throw new Error('Downloaded ioChem-BD bytes do not match the published file size.');
  const checksumAlgorithm = field.checksumAlgorithm.toUpperCase().replace(/[^A-Z0-9]/gu, '');
  let providerChecksumVerified = false;
  const digestName = checksumAlgorithm === 'MD5' ? 'MD5' : checksumAlgorithm === 'SHA1' ? 'SHA-1' : checksumAlgorithm === 'SHA256' ? 'SHA-256' : null;
  if (digestName && /^[a-f0-9]+$/iu.test(field.checksum)) {
    const providerDigest = await crypto.subtle.digest(digestName, bytes);
    const providerHex = [...new Uint8Array(providerDigest)].map(value => value.toString(16).padStart(2, '0')).join('');
    if (providerHex.toLowerCase() !== field.checksum.toLowerCase()) throw new Error('Downloaded ioChem-BD bytes do not match the checksum published for this exact bitstream.');
    providerChecksumVerified = true;
  }
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  const sha256 = [...new Uint8Array(digest)].map(value => value.toString(16).padStart(2, '0')).join('');
  lease.assertActive();
  return new Response(bytes, { status: 200, headers: {
    'content-type': 'application/gzip', 'content-length': String(bytes.byteLength), 'cache-control': 'no-store',
    'x-iochem-item-id': metadata.itemId, 'x-iochem-entry-uuid': uuid, 'x-iochem-field-key': field.key,
    'x-iochem-file-name': field.name, 'x-iochem-file-sha256': sha256, 'x-iochem-provider-checksum': field.checksum,
    'x-iochem-provider-checksum-algorithm': field.checksumAlgorithm, 'x-iochem-provider-checksum-verified': String(providerChecksumVerified), 'x-iochem-license': metadata.license || 'not supplied on item metadata',
    'x-iochem-source-url': metadata.sourceUrl, 'x-iochem-metadata-url': metadata.metadataUrl,
    'x-iochem-content-type': response.headers.get('content-type') || 'not supplied',
    ...corsHeaders,
  } });
  } finally { lease.release(); signal?.removeEventListener('abort', abort); }
}

async function handle(request) {
  const requestUrl = new URL(request.url);
  const originHeader = request.headers.get('origin');
  const origin = originHeader ? normalizedOrigin(originHeader) : null;
  const allowedOrigins = new Set(DEFAULT_ALLOWED_ORIGINS);
  if (originHeader && (!origin || !allowedOrigins.has(origin))) return json({ error: 'Origin is not allowed.' }, 403, responseHeaders(null));
  const headers = responseHeaders(origin);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  if (request.method !== 'GET') return json({ error: 'Only GET is supported.' }, 405, headers);
  if (rateLimited(request)) return json({ error: 'The bounded ioChem-BD request limit has been reached; try again after one minute.' }, 429, { ...headers, 'retry-after': '60' });
  const prefix = '/v1/iochem';
  if (!requestUrl.pathname.startsWith(`${prefix}/`)) return json({ error: 'Route not found.' }, 404, headers);
  const route = requestUrl.pathname.slice(prefix.length);
  const controller = new AbortController();
  if (request.signal.aborted) controller.abort();
  request.signal.addEventListener('abort', () => controller.abort(), { once: true });
  try {
    if (route === '/search') {
      const query = searchQuery(requestUrl.searchParams.get('q'));
      const mode = requestUrl.searchParams.get('mode') || 'name';
      if (!['formula', 'identifier', 'name'].includes(mode)) throw new InputError('The source search mode is invalid.');
      const fieldQuery = mode === 'formula' ? `cml.formula.generic:"${query}"`
        : mode === 'identifier' ? `dc.title:"${query}"` : `"${query}"`;
      const lucene = `${fieldQuery} AND ${COLLECTION_QUERY}`;
      const upstreamUrl = new URL(`${API_PATH}/discover/search/objects`, API_BASE);
      upstreamUrl.searchParams.set('query', lucene); upstreamUrl.searchParams.set('dsoType', 'ITEM');
      upstreamUrl.searchParams.set('size', '20'); upstreamUrl.searchParams.set('page', '0');
      const searchResponse = await jsonFrom(upstreamUrl, MAX_SEARCH_BYTES, { signal: controller.signal });
      const totalSourceHits = Number(searchResponse?._embedded?.searchResult?.page?.totalElements) || 0;
      const result = parseSearch(searchResponse).map(row => ({ ...row,
        metadata: { ...row.metadata, matchedBy: mode === 'formula' ? 'ioChem-BD indexed cml.formula.generic field' : mode === 'identifier' ? 'ioChem-BD item title field' : 'ioChem-BD collection full-text search',
          searchedFormula: mode === 'formula' ? query : undefined, searchedIdentifier: mode === 'identifier' ? query : undefined, matchMode: mode,
          totalSourceHits: totalSourceHits || 0 } }));
      return json({ schema: 'crystal-developer.iochem-search.v1', query, collection: 'PubChemDFT', resultCount: result.length,
        totalSourceHits: totalSourceHits || result.length, results: result }, 200, headers);
    }
    const itemRoute = /^\/item\/([a-f0-9-]{36})(?:\/field\/(gaussian-output|density-cube))?$/iu.exec(route);
    if (!itemRoute) return json({ error: 'Route not found.' }, 404, headers);
    const uuid = safeItemUuid(itemRoute[1]);
    const fieldKey = itemRoute[2];
    if (fieldKey) return await contentFor(uuid, fieldKey, controller.signal, headers);
    return json(await metadataFor(uuid, controller.signal), 200, headers);
  } catch (error) {
    const status = Number.isInteger(error?.status) && error.status >= 400 && error.status <= 599 ? error.status
      : error instanceof InputError ? 400 : 502;
    return json({ error: error instanceof InputError ? error.message : String(error?.message || 'Source request failed').slice(0, 240), source: 'ioChem-BD Browse API', status }, status, headers);
  }
}

export default { fetch: handle };
