import { inspectJson } from '../../contracts/src/json.ts';
import { canonical, freeze } from '../../imports/src/json.ts';
import { inspectBoundStudySettlement } from './study-settlement.ts';
import { sha256Text } from './sha256.ts';

export const studyAttemptHistoryKinds = Object.freeze({
  legacy: 'typed-study-attempt-history@2',
  current: 'typed-study-attempt-history@3',
});
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const id = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:@/-]{0,159}$/.test(value);
const nodeId = value => typeof value === 'string' && /^[A-Za-z][A-Za-z0-9_-]{0,47}$/.test(value);
const inputId = nodeId;
const check = (condition, code = 'VALIDATION_FAILED') => {
  if (!condition) throw Object.assign(new Error('Invalid study attempt history.'), { code });
};
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const bounded = value => inspectJson(value, { maxBytes: 524288, maxDepth: 32, maxNodes: 50000,
  maxArrayLength: 1024, maxProperties: 64 });
const copy = value => JSON.parse(JSON.stringify(value));

function validateReuseObservation(value, binding, rows) {
  check(exact(value, ['schema','reused','dispatched','inputRevision'])
    && value.schema === 'typed-study-reuse-observation@1'
    && Array.isArray(value.reused) && Array.isArray(value.dispatched)
    && value.reused.length <= rows.length && value.dispatched.length <= rows.length);
  const order = rows.map(row => row.id), rowById = new Map(rows.map(row => [row.id, row]));
  const orderedUnique = values => Array.isArray(values) && new Set(values).size === values.length
    && values.every((value, index) => nodeId(value) && rowById.has(value)
      && (index === 0 || order.indexOf(values[index - 1]) < order.indexOf(value)));
  check(orderedUnique(value.reused) && orderedUnique(value.dispatched)
    && !value.reused.some(id => value.dispatched.includes(id))
    && value.reused.every(id => rowById.get(id).status === 'succeeded' && rowById.get(id).phase === 'settled')
    && value.dispatched.every(id => rowById.get(id).phase !== 'never-dispatched'));
  if (value.inputRevision === null) return freeze(copy(value));
  const revision = value.inputRevision;
  check(exact(revision, ['previousCustody','previousInputsSHA256','currentInputsSHA256','changedInputs','invalidated','eligible'])
    && exact(revision.previousCustody, ['attemptId','checkpointSHA256'])
    && id(revision.previousCustody.attemptId) && revision.previousCustody.attemptId !== binding.attemptId
    && digest(revision.previousCustody.checkpointSHA256)
    && digest(revision.previousInputsSHA256) && digest(revision.currentInputsSHA256)
    && revision.previousInputsSHA256 !== revision.currentInputsSHA256
    && revision.currentInputsSHA256 === binding.inputsSHA256
    && Array.isArray(revision.changedInputs) && revision.changedInputs.length > 0 && revision.changedInputs.length <= 32
    && new Set(revision.changedInputs).size === revision.changedInputs.length
    && revision.changedInputs.every(inputId)
    && Array.isArray(revision.invalidated) && revision.invalidated.length <= rows.length
    && Array.isArray(revision.eligible) && revision.eligible.length <= rows.length);
  const invalidatedIds = [];
  for (const item of revision.invalidated) {
    check(exact(item, ['nodeId','inputs']) && nodeId(item.nodeId) && rowById.has(item.nodeId)
      && Array.isArray(item.inputs) && item.inputs.length > 0 && item.inputs.length <= revision.changedInputs.length
      && new Set(item.inputs).size === item.inputs.length
      && item.inputs.every(input => revision.changedInputs.includes(input)));
    invalidatedIds.push(item.nodeId);
  }
  check(orderedUnique(invalidatedIds) && orderedUnique(revision.eligible)
    && !invalidatedIds.some(id => revision.eligible.includes(id))
    && new Set([...invalidatedIds, ...revision.eligible]).size === order.length
    && order.every(id => invalidatedIds.includes(id) || revision.eligible.includes(id))
    && value.reused.every(id => revision.eligible.includes(id))
    && value.dispatched.every(id => invalidatedIds.includes(id)));
  return freeze(copy(value));
}

export async function validateStudyAttemptHistoryRecord(raw) {
  bounded(raw);
  const record = copy(raw);
  const isLegacy = record?.kind === studyAttemptHistoryKinds.legacy && record.version === 2;
  const isCurrent = record?.kind === studyAttemptHistoryKinds.current && record.version === 3;
  check(isLegacy || isCurrent);
  check(exact(record, isLegacy
    ? ['kind','version','projectId','baseRevision','binding','recordedSHA256','cancelled','rows','sha256']
    : ['kind','version','projectId','baseRevision','binding','recordedSHA256','cancelled','rows','reuseObservation','sha256'])
    && id(record.projectId) && Number.isSafeInteger(record.baseRevision) && record.baseRevision >= 1
    && digest(record.recordedSHA256) && typeof record.cancelled === 'boolean' && digest(record.sha256));
  const binding = record.binding;
  check(exact(binding, ['studyId','attemptId','sourceSHA256','methodSHA256','runtimeSHA256','environmentSHA256',
    'permissionsSHA256','definitionSHA256','inputsSHA256']) && id(binding.studyId) && id(binding.attemptId)
    && ['sourceSHA256','methodSHA256','runtimeSHA256','environmentSHA256','permissionsSHA256','definitionSHA256','inputsSHA256']
      .every(key => digest(binding[key])));
  check(Array.isArray(record.rows) && record.rows.length > 0 && record.rows.length <= 16
    && record.rows.every(row => exact(row, ['id','status','phase','artifactSHA256']))
    && new Set(record.rows.map(row => row.id)).size === record.rows.length);
  const settlement = { schema: 'typed-study-settlement@1', binding, cancelled: record.cancelled, rows: record.rows };
  const inspected = await inspectBoundStudySettlement({ expectedBinding: binding,
    expectedNodeIds: record.rows.map(row => row.id), record: settlement, recordedSHA256: record.recordedSHA256 });
  check(inspected.cancelled === record.cancelled && canonical(inspected.rows) === canonical(record.rows), 'INTEGRITY_MISMATCH');
  if (isCurrent) record.reuseObservation = validateReuseObservation(record.reuseObservation, binding, record.rows);
  const { sha256, ...body } = record;
  check(await sha256Text(canonical(body)) === sha256, 'INTEGRITY_MISMATCH');
  return freeze(record);
}

export async function readStudyAttemptHistoryRecords(records, signal) {
  if (signal?.aborted) throw Object.assign(new Error('Study attempt inspection cancelled.'), { code: 'CANCELLED' });
  inspectJson(records, { maxBytes: 8 * 1024 * 1024, maxDepth: 64, maxNodes: 200000,
    maxArrayLength: 10000, maxProperties: 1024 });
  check(Array.isArray(records) && records.length <= 1000);
  const selected = records.filter(row => row && typeof row === 'object'
    && [studyAttemptHistoryKinds.legacy, studyAttemptHistoryKinds.current].includes(row.kind));
  check(selected.length <= 32, 'RESOURCE_LIMIT');
  const snapshot = copy(selected), entries = [], claims = [], seen = new Map();
  for (let index = 0; index < snapshot.length; index++) {
    if (signal?.aborted) throw Object.assign(new Error('Study attempt inspection cancelled.'), { code: 'CANCELLED' });
    try {
      const record = await validateStudyAttemptHistoryRecord(snapshot[index]);
      claims.push(record);
      const key = canonical([record.binding.studyId, record.binding.attemptId]);
      const prior = seen.get(key);
      if (prior !== undefined) {
        entries[prior] = { status: 'invalid' }; entries.push({ status: 'invalid' });
      } else {
        seen.set(key, entries.length);
        entries.push({ status: 'integrity-checked-untrusted', record,
          reuseObservation: record.version === 3
            ? { status: 'observed', ...record.reuseObservation }
            : { status: 'not-recorded-legacy' } });
      }
    } catch { entries.push({ status: 'invalid' }); }
  }
  if (signal?.aborted) throw Object.assign(new Error('Study attempt inspection cancelled.'), { code: 'CANCELLED' });
  return { entries, claims };
}

export async function inspectStudyAttemptHistoryRecords(records, signal) {
  const { entries } = await readStudyAttemptHistoryRecords(records, signal);
  return freeze({ entries, authority: 'none', executed: false, resumeAllowed: false });
}
