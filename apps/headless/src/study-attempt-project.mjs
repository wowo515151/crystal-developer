import { canonical, freeze } from '../../../packages/imports/src/json.ts';
import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { sha256Text } from '../../../packages/chains/src/sha256.ts';
import { inspectBoundStudySettlement } from '../../../packages/sdk/src/chain-invalidation-native.mjs';
import { createOwnedProjectStore } from '../../../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../../../packages/projects/src/store.ts';
import { createProjectResearchPackage, inspectProjectResearchPackageArtifacts } from './project-research-package.ts';

const kind = 'typed-study-attempt-history@2';
const hash = value => sha256Text(canonical(value));
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const id = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9_.:@/-]{0,159}$/.test(value);
const check = (condition, code = 'VALIDATION_FAILED') => {
  if (!condition) throw Object.assign(new Error('Invalid study attempt history.'), { code });
};
const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const bounded = value => inspectJson(value, { maxBytes: 524288, maxDepth: 32, maxNodes: 50000, maxArrayLength: 1024, maxProperties: 64 });

async function checkMetadata(record) {
  bounded(record);
  check(exact(record, ['kind', 'version', 'projectId', 'baseRevision', 'binding', 'recordedSHA256', 'cancelled', 'rows', 'sha256'])
    && record.kind === kind && record.version === 2 && id(record.projectId)
    && Number.isSafeInteger(record.baseRevision) && record.baseRevision >= 1
    && digest(record.recordedSHA256) && typeof record.cancelled === 'boolean'
    && digest(record.sha256));
  const binding = record.binding;
  check(exact(binding, ['studyId', 'attemptId', 'sourceSHA256', 'methodSHA256', 'runtimeSHA256', 'environmentSHA256',
    'permissionsSHA256', 'definitionSHA256', 'inputsSHA256'])
    && id(binding.studyId) && id(binding.attemptId)
    && ['sourceSHA256', 'methodSHA256', 'runtimeSHA256', 'environmentSHA256', 'permissionsSHA256', 'definitionSHA256', 'inputsSHA256']
      .every(key => digest(binding[key])));
  check(Array.isArray(record.rows) && record.rows.length > 0 && record.rows.length <= 16
    && record.rows.every(row => exact(row, ['id', 'status', 'phase', 'artifactSHA256'])));
  const settlement = { schema: 'typed-study-settlement@1', binding, cancelled: record.cancelled, rows: record.rows };
  const inspected = await inspectBoundStudySettlement({ expectedBinding: binding,
    expectedNodeIds: record.rows.map(row => row.id), record: settlement, recordedSHA256: record.recordedSHA256 });
  check(inspected.cancelled === record.cancelled && canonical(inspected.rows) === canonical(record.rows), 'INTEGRITY_MISMATCH');
  const { sha256, ...body } = record;
  check(await hash(body) === sha256, 'INTEGRITY_MISMATCH');
  return freeze(JSON.parse(JSON.stringify(record)));
}

export async function inspectStudyAttemptRecords(records) {
  const { entries } = await inspectHistory(records);
  return freeze({ entries, authority: 'none', executed: false, resumeAllowed: false });
}

async function inspectHistory(records) {
  inspectJson(records, { maxBytes: 8 *  1024 * 1024, maxDepth: 64, maxNodes: 200000,
    maxArrayLength: 10000, maxProperties: 1024 });
  check(Array.isArray(records) && records.length <= 1000);
  const selected = records.filter(row => row && typeof row === 'object' && row.kind === kind);
  check(selected.length <= 32, 'RESOURCE_LIMIT');
  // Snapshot the entire chosen set before the first asynchronous digest.
  const snapshot = JSON.parse(JSON.stringify(selected));
  const entries = [], seen = new Map(), claims = [];
  for (const raw of snapshot) {
    try {
      const record = await checkMetadata(raw);
      // Ambiguity prevents display, but cannot release an existing attempt for reuse.
      claims.push(record);
      const key=canonical([record.binding.studyId,record.binding.attemptId]);
      const prior=seen.get(key);
      if (prior!==undefined) {
        entries[prior]={status:'invalid'};
        entries.push({status:'invalid'});
      } else {
        seen.set(key,entries.length);
        entries.push({ status: 'integrity-checked-untrusted', record });
      }
    } catch { entries.push({ status: 'invalid' }); }
  }
  return { entries, claims };
}

function current(session, projectId, revision, isSelected) {
  return isSelected() === true && session.state.project.id === projectId && session.state.project.revision === revision;
}

async function readbackWithin(session, projectId, milliseconds) {
  let timer;
  try {
    return await Promise.race([session.store.open(projectId), new Promise((_, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error('Readback unavailable.'), { code: 'READBACK_TIMEOUT' })), milliseconds);
    })]);
  } finally { clearTimeout(timer); }
}

/** The complete settlement receipt is supplied from outside the candidate row and is never persisted. */
export async function saveStudyAttempt(session, priorReceipt, projectId, revision, isSelected) {
  check(id(projectId) && Number.isSafeInteger(revision) && revision >= 1 && current(session, projectId, revision, isSelected), 'STALE_STUDY');
  bounded(priorReceipt);
  check(exact(priorReceipt, ['expectedBinding', 'expectedNodeIds', 'record', 'recordedSHA256']), 'VALIDATION_FAILED');
  const receipt = JSON.parse(JSON.stringify(priorReceipt));
  const inspected = await inspectBoundStudySettlement(receipt);
  check(current(session, projectId, revision, isSelected), 'STALE_STUDY');
  const { entries, claims } = await inspectHistory(session.document.authoredRecords);
  check(entries.length < 32, 'RESOURCE_LIMIT');
  check(!claims.some(row => row.recordedSHA256 === inspected.settlementSHA256), 'DUPLICATE');
  check(!claims.some(row => row.binding.studyId === receipt.expectedBinding.studyId
    && row.binding.attemptId === receipt.expectedBinding.attemptId), 'DUPLICATE');
  check(!claims.some(row => row.binding.studyId === receipt.expectedBinding.studyId && row.baseRevision >= revision), 'STALE_STUDY');
  const body = { kind, version: 2, projectId, baseRevision: revision, binding: receipt.expectedBinding,
    recordedSHA256: inspected.settlementSHA256, cancelled: inspected.cancelled,
    rows: inspected.rows.map(row => ({ id: row.id, status: row.status, phase: row.phase, artifactSHA256: row.artifactSHA256 })) };
  const candidate = await checkMetadata({ ...body, sha256: await hash(body) });
  check(current(session, projectId, revision, isSelected), 'STALE_STUDY');
  const appended = await session.appendAuthoredRecords(revision, [candidate], () => current(session, projectId, revision, isSelected));
  const savedRevision = appended.state.project.revision;
  let readback = 'unavailable';
  try {
    const persisted = await readbackWithin(session, projectId, 250);
    const row = persisted.project.revisions.find(item => item.revision === savedRevision);
    const reread = row && await inspectStudyAttemptRecords(row.document.authoredRecords);
    if (reread?.entries.some(entry => entry.status === 'integrity-checked-untrusted' && entry.record.sha256 === candidate.sha256)) {
      readback = 'verified-untrusted';
    }
  } catch { /* A lost readback never upgrades the saved record to trusted evidence. */ }
  // A later re-selection cannot revive a superseded acknowledgement. A closed
  // view also cannot turn an accepted append into an apparent write failure.
  let publicationAllowed = false;
  if (appended.selection === 'current') {
    try { publicationAllowed = current(session, projectId, savedRevision, isSelected); }
    catch { /* The host can still inspect the acknowledgement independently. */ }
  }
  return { projectId, revision: savedRevision, recordSHA256: candidate.sha256, accepted: appended.accepted,
    readback, publicationAllowed };
}

function abortIfNeeded(signal) {
  if (signal?.aborted) throw Object.assign(new Error('Study export cancelled.'), { code: 'CANCELLED' });
}

/** Export and reopen only the native research package. Cancellation is checked around each async boundary. */
export async function exportStudyAttemptPackage(session, projectId, revision, isSelected, allowExport, signal) {
  const selected = () => current(session, projectId, revision, isSelected);
  abortIfNeeded(signal);
  check(selected(), 'STALE_STUDY');
  // The package writer includes the complete project, even when this viewer
  // only shows the settlement list. An active selection alone cannot release it.
  const permit = (action,packageSHA256) => {
    check(typeof allowExport==='function' &&
      allowExport(Object.freeze({action,projectId,revision,packageSHA256,scope:'whole-project'}))===true,
      'PERMISSION_DENIED');
    check(selected(),'STALE_STUDY');
    abortIfNeeded(signal);
  };
  permit('prepare',null);
  const sealed = await createProjectResearchPackage(session.store, projectId, {
    packageId: 'study-attempt-history-v2', createdAt: new Date().toISOString(),
    producer: { id: 'owned-workbench', version: '1' }, dependencyInventory: 'unknown',
  }, sha256Text);
  abortIfNeeded(signal);
  check(selected(), 'STALE_STUDY');
  const entry = sealed.manifest.entries.find(item => item.id === 'entry:native-project');
  check(entry?.availability === 'included' && typeof entry.data === 'string');
  const project = JSON.parse(entry.data);
  check(project.id === projectId && project.revision === revision, 'STALE_STUDY');
  const reopened = await inspectStudyAttemptPackage(sealed.text);
  abortIfNeeded(signal);
  check(selected() && reopened.projectId === projectId && reopened.revision === revision, 'STALE_STUDY');
  permit('release',reopened.packageSHA256);
  return { text: sealed.text, packageSHA256: reopened.packageSHA256, projectId, revision,
    evidence: reopened.evidence, imported: false, executed: false, authority: 'none',
    permissionStatus: 'allowed-for-this-export' };
}

export async function inspectStudyAttemptPackage(text) {
  const store = createOwnedProjectStore(new MemoryProjectBackend(), { hash: sha256Text, timestamp: () => new Date().toISOString() });
  const opened = await inspectProjectResearchPackageArtifacts(text, store.services, sha256Text);
  const latest = opened.original.revisions.at(-1);
  check(latest, 'VALIDATION_FAILED');
  const evidence = await inspectStudyAttemptRecords(latest.document.authoredRecords);
  const revisions = new Map(opened.original.revisions.map(row => [row.revision, row.document]));
  // The save appends the receipt in the revision immediately after its base.
  const entries = evidence.entries.map(entry => {
    if (entry.status === 'invalid') return entry;
    const { record } = entry;
    const saved = revisions.get(record.baseRevision + 1);
    if (record.projectId !== opened.original.id || !revisions.has(record.baseRevision) || !saved) {
      return { status: 'invalid' };
    }
    const expected = canonical(record);
    return saved.authoredRecords.some(row => row?.kind === kind && row.sha256 === record.sha256 &&
      canonical(row) === expected) ? entry : { status: 'invalid' };
  });
  return freeze({ packageSHA256: opened.manifest.integrity.sha256, projectId: opened.original.id,
    revision: latest.revision, evidence: { ...evidence, entries },
    imported: false, executed: false, authority: 'none', replayPerformed: false, permissionStatus: 'not-assessed' });
}
