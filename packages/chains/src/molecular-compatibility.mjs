import { accountMolecularCohort } from './molecular-cohort-accounting.mjs';
import { sha256Text } from './sha256.ts';

export const retainedMolecularSample = Object.freeze({
  path: '.runtime/molecular-identity-structure-followup-20261226-v3/receipt.json',
  sha256: '8c32dd81e4c0e1167a03fe6f4ce6ebcf7192476ae732b3da013745fe8da64b4e',
  sourceCommit: 'ec8b42078a0cbb4b42daf805cf8879a01eacc13c'
});

const methods = Object.freeze([
  Object.freeze({ id: 'pair-distance-histogram@1', requiresDimension: 3, requiredInput: 'retained-sdf-body' }),
  Object.freeze({ id: 'openchemlib-mmff94', requiresDimension: 3, requiredInput: 'retained-isomeric-smiles' })
]);
const fail = code => { throw Object.assign(new Error(code), { code }); };
// This versioned, first-party registry is the sole rights allowlist. Entries
// require exact CID, record digest, field, use, and evidence path and digest.
// It intentionally has no production permissions until such evidence exists.
const pubchemItemTrustRegistry = Object.freeze({
  schema: 'crystaldeveloper.pubchem-item-trust-registry@1', version: 1,
  entries: Object.freeze([]),
  limitations: Object.freeze(['No item-specific reviewed permission evidence is present.',
    'No production record, field, or method use is admitted.'])
});
const methodFields = Object.freeze({
  'pair-distance-histogram@1': Object.freeze({ field: 'sdf.rawText', recordKind: 'sdf' }),
  'openchemlib-mmff94': Object.freeze({ field: 'properties.SMILES', recordKind: 'properties' })
});
const exactRecord = value => value && typeof value === 'object' && !Array.isArray(value);
const exactDigest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const exactId = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:@-]{0,159}$/.test(value);
function validRegistry() {
  if (pubchemItemTrustRegistry.schema !== 'crystaldeveloper.pubchem-item-trust-registry@1' ||
      pubchemItemTrustRegistry.version !== 1 || !Array.isArray(pubchemItemTrustRegistry.entries)) fail('TRUST_REGISTRY');
  const seen = new Set();
  for (const entry of pubchemItemTrustRegistry.entries) {
    if (!exactRecord(entry) || Object.keys(entry).sort().join(',') !== 'cid,evidenceId,evidencePath,evidenceSHA256,field,recordKind,recordSHA256,use' ||
        !/^[1-9]\d{0,9}$/.test(entry.cid) || !exactDigest(entry.recordSHA256) || !exactId(entry.evidenceId) ||
        typeof entry.evidencePath !== 'string' || !/^docs\/verification\/[A-Za-z0-9_.\/-]{1,200}$/.test(entry.evidencePath) ||
        entry.evidencePath.split('/').includes('..') || !exactDigest(entry.evidenceSHA256) || !Object.hasOwn(methodFields, entry.use) ||
        entry.field !== methodFields[entry.use].field || entry.recordKind !== methodFields[entry.use].recordKind)
      fail('TRUST_REGISTRY');
    const key = [entry.cid, entry.recordKind, entry.recordSHA256, entry.field, entry.use].join('\u0000');
    if (seen.has(key)) fail('TRUST_REGISTRY');
    seen.add(key);
  }
}
validRegistry();

function pinnedUse(record, method) {
  const binding = methodFields[method?.id];
  if (!binding || !record || record.source !== 'pubchem' || !/^[1-9]\d{0,9}$/.test(record.cid ?? '')) return false;
  const recordSHA256 = binding.recordKind === 'sdf' ? record.sdf?.sha256 : record.properties?.sha256;
  return exactDigest(recordSHA256) && pubchemItemTrustRegistry.entries.some(entry => entry.cid === record.cid &&
    entry.recordKind === binding.recordKind && entry.recordSHA256 === recordSHA256 && entry.field === binding.field && entry.use === method.id);
}

/** Caller rights fields are ignored; only exact first-party registry pins count. */
export function reviewedPubChemItemUse(record, method) {
  return pinnedUse(record, method)
    ? Object.freeze({ permitted: true, status: 'exact-reviewed-registry-match', reason: null })
    : Object.freeze({ permitted: false, status: 'not-reviewed', reason: 'SOURCE_RIGHTS_UNASSESSED' });
}

export function pubchemMethodSupportReasons(record, method) {
  if (!record) return Object.freeze(['SOURCE_RECORD_UNAVAILABLE']);
  const reasons = [];
  if (record.sdf?.dimension !== method.requiresDimension) reasons.push('REQUIRED_DIMENSION_UNAVAILABLE');
  if (method.requiredInput === 'retained-sdf-body' && typeof record.sdf?.rawText !== 'string') reasons.push('RETAINED_SDF_BODY_ABSENT');
  if (method.requiredInput === 'retained-isomeric-smiles' && typeof record.properties?.values?.SMILES !== 'string')
    reasons.push('RETAINED_ISOMERIC_SMILES_ABSENT');
  return Object.freeze(reasons);
}

const ternary = value => value === true ? 'present' : value === false ? 'absent' : 'unknown';
/** Metadata-only classifier; it cannot grant source rights or scientific admission. */
export function classifyPubChemMetadata(metadata) {
  const descriptor = key => {
    const value = exactRecord(metadata) ? Object.getOwnPropertyDescriptor(metadata, key) : undefined;
    return value && Object.hasOwn(value, 'value') ? value.value : undefined;
  };
  const charge = descriptor('charge');
  const ion = Number.isSafeInteger(charge) && Math.abs(charge) <= 1000 ? (charge === 0 ? 'neutral' : 'ion') : 'unknown';
  const openShell = ternary(descriptor('openShell'));
  const stereoisomer = ternary(descriptor('stereoisomer'));
  const fragment = ternary(descriptor('fragment'));
  const unsupported = ternary(descriptor('unsupported'));
  const positive = ion === 'neutral' && openShell === 'absent' && stereoisomer === 'absent' && fragment === 'absent' &&
    unsupported === 'absent';
  return Object.freeze({ ion, openShell, stereoisomer, fragment, unsupported,
    metadataControl: positive ? 'positive-metadata-control' : 'not-positive-metadata-control',
    scope: 'metadata-only-control', productionAdmission: false });
}

export function pubchemItemTrustRegistrySummary() {
  return Object.freeze({ schema: pubchemItemTrustRegistry.schema, version: pubchemItemTrustRegistry.version,
    entryCount: pubchemItemTrustRegistry.entries.length, productionPermittedEntries: pubchemItemTrustRegistry.entries.length,
    limitations: pubchemItemTrustRegistry.limitations });
}
const own = (v, k) => Object.hasOwn(v, k);
function dataValue(value, key, code) {
  const descriptor = value && (typeof value === 'object' || typeof value === 'function')
    ? Object.getOwnPropertyDescriptor(value, key) : undefined;
  if (descriptor && !own(descriptor, 'value')) fail(code);
  return descriptor?.value;
}

function snapshotRequests(requests, direction) {
  if (!Array.isArray(requests)) fail('REQUESTS');
  const length = dataValue(requests, 'length', 'REQUESTS');
  if (!Number.isInteger(length) || length < 1 || length > 16) fail('REQUESTS');
  const snapshot = [];
  for (let index = 0; index < length; index++) {
    const key = String(index);
    if (!own(requests, key)) fail('REQUESTS');
    const request = dataValue(requests, key, 'REQUESTS');
    if (!request || (typeof request !== 'object' && typeof request !== 'function')) fail('REQUEST_ID');
    const requestId = dataValue(request, 'requestId', 'REQUEST_ID');
    if (typeof requestId !== 'string' || requestId.length < 1 || requestId.length > 96) fail('REQUEST_ID');
    const selector = direction === 'record-first'
      ? dataValue(request, 'recordCid', 'SELECTOR') : dataValue(request, 'methodId', 'SELECTOR');
    if (typeof selector !== 'string' || !selector) fail('SELECTOR');
    snapshot.push(Object.freeze({ requestId, selector }));
  }
  return Object.freeze(snapshot);
}

async function readRetainedReceipt(text) {
  if (typeof text !== 'string' || new TextEncoder().encode(text).length > 524288) fail('RECEIPT_SIZE');
  const digest = await sha256Text(text);
  if (digest !== retainedMolecularSample.sha256) fail('RECEIPT_DIGEST');
  let receipt;
  try { receipt = JSON.parse(text); } catch { fail('RECEIPT_JSON'); }
  if (receipt?.schema !== 'crystaldeveloper.molecular-identity-structure-followup@1' ||
      receipt.source?.commit !== retainedMolecularSample.sourceCommit || receipt.cohort?.sourceCommit !== retainedMolecularSample.sourceCommit ||
      receipt.cohort?.records?.length !== 8) fail('RECEIPT_IDENTITY');
  const records = receipt.cohort.records;
  if (records.some((r, i) => !r || !/^[1-9]\d{0,9}$/.test(r.cid) || r.source !== 'pubchem' ||
      ![2, 3].includes(r.sdf?.dimension) || !/^[a-f0-9]{64}$/.test(r.sdf?.sha256 ?? '') ||
      typeof r.identityMatched !== 'boolean' || typeof r.sdf?.status !== 'string')) fail('RECEIPT_RECORD');
  return { receipt, records };
}

function firstFailure(record, method) {
  if (!record) return 'SOURCE_RECORD_UNAVAILABLE';
  if (!record.identityMatched) return 'SOURCE_IDENTITY_UNMATCHED';
  if (!reviewedPubChemItemUse(record, method).permitted) return 'SOURCE_RIGHTS_UNASSESSED';
  if (record.sdf.status !== 'captured') return 'SOURCE_DATA_UNAVAILABLE';
  const unsupported = pubchemMethodSupportReasons(record, method);
  if (unsupported.length) return unsupported[0];
  return null;
}

function countStatus(values, allowed) {
  return Object.fromEntries(allowed.map(status => [status, values.filter(value => value === status).length]));
}

function itemEvidenceFor(pairs, records) {
  const support = {}, failures = {};
  let permitted = 0;
  for (const pair of pairs) {
    if (!pair.record) {
      support.SOURCE_RECORD_UNAVAILABLE = (support.SOURCE_RECORD_UNAVAILABLE ?? 0) + 1;
      const first = firstFailure(pair.record, pair.method) ?? 'none';
      failures[first] = (failures[first] ?? 0) + 1;
      continue;
    }
    const review = reviewedPubChemItemUse(pair.record, pair.method);
    if (review.permitted) permitted++;
    for (const reason of pubchemMethodSupportReasons(pair.record, pair.method))
      support[reason] = (support[reason] ?? 0) + 1;
    const first = firstFailure(pair.record, pair.method) ?? 'none';
    failures[first] = (failures[first] ?? 0) + 1;
  }
  const metadata = records.map(record => classifyPubChemMetadata({
    charge: record.properties?.values?.Charge,
    openShell: record.properties?.values?.OpenShell,
    stereochemistry: record.properties?.values?.Stereochemistry,
    fragment: record.properties?.values?.Fragment
  }));
  return Object.freeze({ scope: 'versioned-first-party-item-registry-and-retained-metadata',
    requestedPairs: pairs.length, retainedRecordMethodPairs: pairs.filter(pair => pair.record).length,
    productionPermittedPairs: permitted,
    firstFailureCounts: Object.freeze(failures), independentSupportReasons: Object.freeze(support),
    metadata: Object.freeze({ ion: Object.freeze(countStatus(metadata.map(row => row.ion), ['neutral','ion','unknown'])),
      openShell: Object.freeze(countStatus(metadata.map(row => row.openShell), ['present','absent','unknown'])),
    stereoisomer: Object.freeze(countStatus(metadata.map(row => row.stereoisomer), ['present','absent','unknown'])),
      fragment: Object.freeze(countStatus(metadata.map(row => row.fragment), ['present','absent','unknown'])),
      unsupported: Object.freeze(countStatus(metadata.map(row => row.unsupported), ['present','absent','unknown'])) }),
    metadataOnly: true, scientificAdmission: false, execution: 'not-run' });
}

/** Read-only planner. Both navigation directions call this same record/method predicate. */
export async function planMolecularCompatibility(receiptText, options = {}) {
  const direction = dataValue(options, 'direction', 'DIRECTION');
  if (!['record-first', 'method-first'].includes(direction)) fail('DIRECTION');
  const requests = snapshotRequests(dataValue(options, 'requests', 'REQUESTS'), direction);
  const signal = dataValue(options, 'signal', 'REQUESTS');
  const { records } = await readRetainedReceipt(receiptText);
  const byCid = new Map(records.map(record => [record.cid, record]));
  const methodById = new Map(methods.map(method => [method.id, method]));
  const requestIds = new Set();
  const selectors = new Map();
  const rows = requests.map(({ requestId, selector }) => {
    if (requestIds.has(requestId)) fail('REQUEST_ID');
    const repeated = selectors.get(selector);
    requestIds.add(requestId);
    if (repeated !== undefined) return { requestId, retrieved: false, dimension: null, identity: 'not-checked',
      eligible: false, attempted: false, completed: false, disposition: 'duplicate', duplicateOf: repeated,
      selector, firstFailure: 'DUPLICATE_REQUEST' };
    selectors.set(selector, requestId);
    if (signal?.aborted) return { requestId, retrieved: false, dimension: null, identity: 'not-checked',
      eligible: false, attempted: false, completed: false, disposition: 'cancelled', selector, firstFailure: 'CANCELLED' };
    if (direction === 'record-first') {
      const record = byCid.get(selector) ?? null;
      const pairs = methods.map(method => ({ methodId: method.id, firstFailure: firstFailure(record, method) }));
      const eligible = pairs.filter(pair => pair.firstFailure === null);
      return { requestId, selector, recordCid: selector, retrieved: Boolean(record), dimension: record?.sdf?.dimension ?? null,
        parsed: false, identity: record?.identityMatched ? 'matched' : record ? 'conflict' : 'not-checked', eligible: eligible.length > 0,
        permitted: Boolean(record && methods.some(method => reviewedPubChemItemUse(record, method).permitted)), attempted: false, completed: false,
        disposition: record && record.identityMatched ? 'ineligible' : record ? 'identity-conflict' : 'unavailable',
        firstFailure: pairs.find(pair => pair.firstFailure)?.firstFailure ?? null, methods: pairs };
    }
    const method = methodById.get(selector);
    if (!method) fail('METHOD');
    const pairs = records.map(record => ({ recordCid: record.cid, firstFailure: firstFailure(record, method) }));
    const eligible = pairs.filter(pair => pair.firstFailure === null);
    return { requestId, selector, methodId: selector, retrieved: false, parsed: false, dimension: null, identity: 'not-checked',
      eligible: eligible.length > 0, permitted: records.some(record => reviewedPubChemItemUse(record, method).permitted), attempted: false,
      completed: false, disposition: eligible.length > 0 ? 'pending' : 'ineligible',
      firstFailure: pairs.find(pair => pair.firstFailure)?.firstFailure ?? 'NO_COMPATIBLE_RECORD', records: pairs };
  });
  const accounting = direction === 'record-first' ? accountMolecularCohort(rows.map(row => row.requestId), rows) : (() => {
    const dispositions = Object.fromEntries(['completed','duplicate','unavailable','ineligible','identity-conflict','unsupported',
      'software-failure','cancelled','pending'].map(value => [value, rows.filter(row => row.disposition === value).length]));
    return Object.freeze({ requested: rows.length, retrieved: 0, dimensions: Object.freeze({ '2d': 0, '3d': 0, unknown: 0 }),
      identityMatched: 0, identityConflicts: 0, eligible: rows.filter(row => row.eligible).length,
      attempted: 0, completed: 0, dispositions: Object.freeze(dispositions), orderedRequestIds: Object.freeze(rows.map(row => row.requestId)) });
  })();
  const uniqueSourceRecords = new Set(rows.flatMap(row => row.retrieved && row.recordCid ? [row.recordCid] :
    Array.isArray(row.records) ? row.records.map(item => item.recordCid) : []));
  const uniqueSourceRecordCount = uniqueSourceRecords.size;
  const selectedPairs = [];
  const selectedRecords = new Map();
  if (direction === 'record-first') {
    for (const row of rows) {
      if (row.disposition === 'duplicate' || row.disposition === 'cancelled') continue;
      const record = byCid.get(row.selector) ?? null;
      if (record) selectedRecords.set(record.cid, record);
      for (const method of methods) selectedPairs.push({ record, method });
    }
  } else {
    const seenMethods = new Set();
    for (const row of rows) {
      if (row.disposition === 'duplicate' || row.disposition === 'cancelled') continue;
      const method = methodById.get(row.selector);
      if (!method || seenMethods.has(method.id)) continue;
      seenMethods.add(method.id);
      for (const record of records) { selectedRecords.set(record.cid, record); selectedPairs.push({ record, method }); }
    }
  }
  return Object.freeze({ schema: 'crystaldeveloper.molecular-compatibility@1', direction,
    evidence: { status: 'retained-summary-only', source: 'PubChem', receiptPath: retainedMolecularSample.path,
      receiptSHA256: retainedMolecularSample.sha256, sourceCommit: retainedMolecularSample.sourceCommit,
      providerRecordsReturned: records.length, distinctSourceRecords: new Set(records.map(row => row.cid)).size,
      rawSdfBodiesRetained: records.filter(row => typeof row.sdf.rawText === 'string').length,
      itemSpecificRightsPermitted: records.filter(record => methods.some(method => reviewedPubChemItemUse(record, method).permitted)).length,
      itemTrustRegistry: pubchemItemTrustRegistrySummary(),
      scientificAdmission: false },
    accounting: { ...accounting, returned: rows.filter(row => row.retrieved).length,
      parsed: rows.filter(row => row.parsed).length, uniqueSourceRecordCount, permitted: rows.filter(row => row.permitted).length,
      methodEligible: rows.filter(row => row.eligible).length, attempted: 0, completed: 0 },
    itemEvidence: itemEvidenceFor(selectedPairs, [...selectedRecords.values()]), rows,
    methods, execution: 'not-run', authority: 'none' });
}

export async function inspectRetainedMolecularCompatibility(receiptText, request) {
  return await planMolecularCompatibility(receiptText, request);
}
