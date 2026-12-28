import { canonical, freeze } from '../../../packages/imports/src/json.ts';
import { inspectJson } from '../../../packages/contracts/src/json.ts';
import { sha256Text } from '../../../packages/chains/src/sha256.ts';
import { inspectBoundStudySettlement } from '../../../packages/sdk/src/chain-invalidation-native.mjs';
import { inspectStudyAttemptHistoryRecords, validateStudyAttemptHistoryRecord,
  studyAttemptHistoryKinds } from '../../../packages/chains/src/study-attempt-history.mjs';
import { createOwnedProjectStore } from '../../../packages/projects/src/owned-project-contracts.ts';
import { MemoryProjectBackend } from '../../../packages/projects/src/store.ts';
import { createProjectResearchPackage, inspectProjectResearchPackageArtifacts } from './project-research-package.ts';

const kind = studyAttemptHistoryKinds.current;
const legacyKind = studyAttemptHistoryKinds.legacy;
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
  check(id(record.projectId) && Number.isSafeInteger(record.baseRevision) && record.baseRevision >= 1);
  return validateStudyAttemptHistoryRecord(record);
}

export async function inspectStudyAttemptRecords(records) {
  return inspectStudyAttemptHistoryRecords(records);
}

async function inspectHistory(records) {
  inspectJson(records, { maxBytes: 8 *  1024 * 1024, maxDepth: 64, maxNodes: 200000,
    maxArrayLength: 10000, maxProperties: 1024 });
  check(Array.isArray(records) && records.length <= 1000);
  const selected = records.filter(row => row && typeof row === 'object' && [kind, legacyKind].includes(row.kind));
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
export async function saveStudyAttempt(session, priorReceipt, projectId, revision, isSelected, runObservation) {
  check(id(projectId) && Number.isSafeInteger(revision) && revision >= 1 && current(session, projectId, revision, isSelected), 'STALE_STUDY');
  bounded(priorReceipt);
  check(exact(priorReceipt, ['expectedBinding', 'expectedNodeIds', 'record', 'recordedSHA256']), 'VALIDATION_FAILED');
  const receipt = JSON.parse(JSON.stringify(priorReceipt));
  const inspected = await inspectBoundStudySettlement(receipt);
  const observation = runObservation == null ? null : JSON.parse(JSON.stringify(runObservation));
  if (observation) bounded(observation);
  check(current(session, projectId, revision, isSelected), 'STALE_STUDY');
  const { entries, claims } = await inspectHistory(session.document.authoredRecords);
  check(entries.length < 32, 'RESOURCE_LIMIT');
  check(!claims.some(row => row.recordedSHA256 === inspected.settlementSHA256), 'DUPLICATE');
  check(!claims.some(row => row.binding.studyId === receipt.expectedBinding.studyId
    && row.binding.attemptId === receipt.expectedBinding.attemptId), 'DUPLICATE');
  check(!claims.some(row => row.binding.studyId === receipt.expectedBinding.studyId && row.baseRevision >= revision), 'STALE_STUDY');
  const rows = inspected.rows.map(row => ({ id: row.id, status: row.status, phase: row.phase, artifactSHA256: row.artifactSHA256 }));
  const body = { kind: observation ? kind : legacyKind, version: observation ? 3 : 2,
    projectId, baseRevision: revision, binding: receipt.expectedBinding,
    recordedSHA256: inspected.settlementSHA256, cancelled: inspected.cancelled, rows };
  if (observation) body.reuseObservation = { schema: 'typed-study-reuse-observation@1',
    reused: observation.reused, dispatched: observation.dispatched,
    inputRevision: observation.inputRevision === null ? null : {
      previousAttemptId: observation.inputRevision.previousCustody?.attemptId,
      previousInputsSHA256: observation.inputRevision.previousInputsSHA256,
      currentInputsSHA256: observation.inputRevision.currentInputsSHA256,
      changedInputs: observation.inputRevision.changedInputs,
      invalidated: observation.inputRevision.invalidated, eligible: observation.inputRevision.eligible
    } };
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
    packageId: 'study-attempt-history-v3', createdAt: new Date().toISOString(),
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
    const prior = revisions.get(record.baseRevision), saved = revisions.get(record.baseRevision + 1);
    if (record.projectId !== opened.original.id || !prior || !saved) {
      return { status: 'invalid' };
    }
    const expected = canonical(record);
    const before = prior.authoredRecords, after = saved.authoredRecords;
    const isExactAppend = Array.isArray(before) && Array.isArray(after) && after.length === before.length + 1
      && before.every((row, index) => canonical(row) === canonical(after[index]))
      && [kind, legacyKind].includes(after.at(-1)?.kind) && after.at(-1).sha256 === record.sha256
      && canonical(after.at(-1)) === expected;
    return isExactAppend ? entry : { status: 'invalid' };
  });
  return freeze({ packageSHA256: opened.manifest.integrity.sha256, projectId: opened.original.id,
    revision: latest.revision, evidence: { ...evidence, entries },
    imported: false, executed: false, authority: 'none', replayPerformed: false, permissionStatus: 'not-assessed' });
}
