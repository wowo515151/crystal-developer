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
  // The retained receipt is aggregate provenance; it contains no item-specific
  // reuse decision. Never promote its global notice into permission.
  if (!record.rights || record.rights.status !== 'permitted') return 'SOURCE_RIGHTS_UNASSESSED';
  if (record.sdf.status !== 'captured') return 'SOURCE_DATA_UNAVAILABLE';
  if (record.sdf.dimension !== method.requiresDimension) return 'REQUIRED_DIMENSION_UNAVAILABLE';
  if (method.requiredInput === 'retained-sdf-body' && typeof record.sdf.rawText !== 'string') return 'RETAINED_SDF_BODY_ABSENT';
  if (method.requiredInput === 'retained-isomeric-smiles' && typeof record.properties?.values?.SMILES !== 'string') return 'RETAINED_ISOMERIC_SMILES_ABSENT';
  return null;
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
        permitted: Boolean(record?.rights?.status === 'permitted'), attempted: false, completed: false,
        disposition: record && record.identityMatched ? 'ineligible' : record ? 'identity-conflict' : 'unavailable',
        firstFailure: pairs.find(pair => pair.firstFailure)?.firstFailure ?? null, methods: pairs };
    }
    const method = methodById.get(selector);
    if (!method) fail('METHOD');
    const pairs = records.map(record => ({ recordCid: record.cid, firstFailure: firstFailure(record, method) }));
    const eligible = pairs.filter(pair => pair.firstFailure === null);
    return { requestId, selector, methodId: selector, retrieved: false, parsed: false, dimension: null, identity: 'not-checked',
      eligible: eligible.length > 0, permitted: records.some(record => record.rights?.status === 'permitted'), attempted: false,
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
  return Object.freeze({ schema: 'crystaldeveloper.molecular-compatibility@1', direction,
    evidence: { status: 'retained-summary-only', source: 'PubChem', receiptPath: retainedMolecularSample.path,
      receiptSHA256: retainedMolecularSample.sha256, sourceCommit: retainedMolecularSample.sourceCommit,
      providerRecordsReturned: records.length, distinctSourceRecords: new Set(records.map(row => row.cid)).size,
      rawSdfBodiesRetained: records.filter(row => typeof row.sdf.rawText === 'string').length,
      itemSpecificRightsPermitted: records.filter(row => row.rights?.status === 'permitted').length,
      scientificAdmission: false },
    accounting: { ...accounting, returned: rows.filter(row => row.retrieved).length,
      parsed: rows.filter(row => row.parsed).length, uniqueSourceRecordCount, permitted: rows.filter(row => row.permitted).length,
      methodEligible: rows.filter(row => row.eligible).length, attempted: 0, completed: 0 }, rows,
    methods, execution: 'not-run', authority: 'none' });
}

export async function inspectRetainedMolecularCompatibility(receiptText, request) {
  return await planMolecularCompatibility(receiptText, request);
}
