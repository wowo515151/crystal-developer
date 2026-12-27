'use strict';

const { isDeepStrictEqual } = require('node:util');

const ROLE_NAMES = Object.freeze(['Conformance', 'Performance', 'Ethics']);
const STATE_FIELDS = Object.freeze([
  'next_hourly_review_utc',
  'next_role_sequence',
  'hourly_admin_latest',
  'hourly_admin_history',
]);
const SHA256 = /^[a-f0-9]{64}$/;
const { createHash } = require('node:crypto');

function issue(code, detail) { return { code, detail }; }

function parseCycle(cycle) {
  const match = typeof cycle?.label === 'string'
    ? /^(\d{4}-\d{2}-\d{2}) (\d{2}):00 ABT$/.exec(cycle.label)
    : null;
  const errors = [];
  if (!match) return { errors: [issue('cycle-label-invalid', 'Expected YYYY-MM-DD HH:00 ABT.')] };
  const [, date, hourText] = match;
  const hour = Number(hourText);
  const local = new Date(`${date}T${String(hour).padStart(2, '0')}:00:00Z`);
  if (!Number.isFinite(local.getTime()) || local.toISOString().slice(0, 10) !== date || hour < 0 || hour > 23)
    errors.push(issue('cycle-date-invalid', 'Cycle date or hour is invalid.'));
  // Alberta is UTC-06:00 for cycle dates on and after 2026-11-01.
  if (!errors.length && date >= '2026-11-01') {
    const expected = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate(), hour + 6)).toISOString();
    if (Date.parse(cycle.nextUTC) !== Date.parse(expected)) errors.push(issue('cycle-utc-mismatch', `ABT cycle must map to ${expected}.`));
  }
  if (!Number.isSafeInteger(cycle.firstSequence) || cycle.firstSequence < 1)
    errors.push(issue('first-sequence-invalid', 'firstSequence must be a positive integer.'));
  if (Array.isArray(cycle.roleSequences)) {
    const expected = [cycle.firstSequence, cycle.firstSequence + 1, cycle.firstSequence + 2];
    if (JSON.stringify(cycle.roleSequences) !== JSON.stringify(expected))
      errors.push(issue('role-sequence-plan-mismatch', `Expected ordered role sequences ${expected.join(', ')}.`));
  }
  return { errors, date, hour, expectedOwner: `/root/admin${String(hour).padStart(2, '0')}` };
}

function digest(bytes) { return createHash('sha256').update(bytes).digest('hex'); }

function jsonBytesMatch(bytes, value) {
  if (!Buffer.isBuffer(bytes)) return false;
  try { return isDeepStrictEqual(JSON.parse(bytes.toString('utf8')), value); }
  catch { return false; }
}

function assignmentAuthorizationSummary(proof) {
  if (!proof) return undefined;
  return {
    approvalPath: proof.approvalPath,
    approvalSHA256: proof.approvalSHA256,
    auditPath: proof.auditPath,
    auditSHA256: proof.auditSHA256,
    owner: proof.audit?.assignment?.owner,
    pass: proof.audit?.assignment?.pass,
    cycle: proof.audit?.cycle?.label,
    configuredModel: proof.audit?.assignment?.configuredModel,
    configuredReasoningEffort: proof.audit?.assignment?.configuredReasoningEffort,
  };
}

function verifyAssignmentProof(assignment, cycle, cycleInfo, proof, approvalRecord, proofPins) {
  const errors = [];
  const fail = (code, detail) => errors.push(issue(code, detail));
  if (!proof || typeof proof !== 'object') return [issue('assignment-proof-missing', 'A non-default owner requires a Root-approved audit receipt proof.')];
  const relativePath = value => typeof value === 'string' && value.length > 0 &&
    !value.startsWith('/') && !/^[a-z]:/i.test(value) && !value.replace(/\\/g, '/').split('/').includes('..');
  if (!relativePath(proof.approvalPath) || !relativePath(proof.auditPath))
    fail('assignment-proof-path-invalid', 'Approval and audit receipt paths must be project-relative and must not escape the project.');
  if (!proof.approval || !proof.audit || !Buffer.isBuffer(proof.approvalBytes) || !Buffer.isBuffer(proof.auditBytes)) {
    fail('assignment-proof-evidence-missing', 'Parsed approval and audit records with their exact raw Buffer bytes are required.');
    return errors;
  }
  const approvalDigest = digest(proof.approvalBytes);
  const auditDigest = digest(proof.auditBytes);
  if (!SHA256.test(proofPins?.approvalSHA256 || '') || !SHA256.test(proofPins?.auditSHA256 || ''))
    fail('assignment-proof-pins-missing', 'An independently sourced Root approval digest and its bound audit digest are required.');
  if (!SHA256.test(proof.approvalSHA256 || '') || approvalDigest !== proof.approvalSHA256 ||
      proof.approvalSHA256 !== proofPins?.approvalSHA256 || !jsonBytesMatch(proof.approvalBytes, proof.approval))
    fail('assignment-proof-approval-bytes-mismatch', 'Parsed Root approval must match its exact raw bytes and pinned digest.');
  if (!SHA256.test(proof.auditSHA256 || '') || auditDigest !== proof.auditSHA256 ||
      proof.auditSHA256 !== proofPins?.auditSHA256 || !jsonBytesMatch(proof.auditBytes, proof.audit))
    fail('assignment-proof-audit-bytes-mismatch', 'Parsed assignment audit must match its exact raw bytes and pinned digest.');
  const rootApproval = proof.approval;
  const audit = proof.audit;
  if (rootApproval.finalOwnerRelease !== true || rootApproval.rolesAccepted !== true || rootApproval.auditSHA256 !== proof.auditSHA256 ||
      rootApproval.auditSHA256 !== proofPins?.auditSHA256)
    fail('assignment-proof-root-approval-mismatch', 'The pinned Root approval must release accepted roles and bind the exact audit digest.');
  if (approvalRecord && (approvalRecord.sha256 !== proof.approvalSHA256 ||
      Date.parse(approvalRecord.cycleUTC) !== Date.parse(cycle?.nextUTC) ||
      approvalRecord.firstSequence !== cycle?.firstSequence || approvalRecord.preimage !== rootApproval.preimage))
    fail('assignment-proof-closeout-approval-mismatch', 'Closeout approval must match the proof digest, cycle, sequence, and accepted state preimage.');
  if (Date.parse(rootApproval.cycle) !== Date.parse(cycle?.nextUTC) || rootApproval.firstSequence !== cycle?.firstSequence ||
      Date.parse(audit.cycle?.nextUTC) !== Date.parse(cycle?.nextUTC) || audit.cycle?.label !== cycle?.label ||
      audit.cycle?.firstSequence !== cycle?.firstSequence ||
      JSON.stringify(audit.cycle?.roleSequences) !== JSON.stringify([cycle?.firstSequence, cycle?.firstSequence + 1, cycle?.firstSequence + 2]))
    fail('assignment-proof-cycle-mismatch', 'Root approval and audit must bind the exact ABT cycle, UTC start, and three role sequences.');
  if (audit.assignment?.owner !== assignment?.owner || audit.assignment?.cycle !== cycle?.label ||
      audit.assignment?.pass !== assignment?.pass || audit.assignment?.pass !== proof.pass || audit.assignment?.configuredModel !== assignment?.configuredModel ||
      audit.assignment?.configuredReasoningEffort !== assignment?.configuredReasoningEffort ||
      audit.assignment?.actualAgentModelNotExposedByRuntime !== true)
    fail('assignment-proof-owner-mismatch', 'Audit owner, pass, cycle, configured model, and effort must match the supplied assignment.');
  if (!SHA256.test(rootApproval.preimage || ''))
    fail('assignment-proof-preimage-invalid', 'Root approval must bind a lowercase SHA-256 state preimage.');
  return errors;
}

function validateAssignment(assignment, cycleInfo, cycle, assignmentProof, approvalRecord, assignmentProofPins) {
  const errors = [];
  if (!/^\/root\/admin\d{2}$/.test(assignment?.owner || '')) {
    errors.push(issue('assignment-owner-invalid', 'Supply the actual /root/adminXX assignment.'));
  } else if (cycleInfo.expectedOwner && assignment.owner !== cycleInfo.expectedOwner) {
    const proofErrors = verifyAssignmentProof(assignment, cycle, cycleInfo, assignmentProof, approvalRecord, assignmentProofPins);
    if (proofErrors.length) {
      errors.push(issue('administrator-owner-mismatch', `Cycle owner must be ${cycleInfo.expectedOwner}; received ${assignment.owner}.`));
      errors.push(...proofErrors);
    }
  } else if (assignmentProof) {
    errors.push(...verifyAssignmentProof(assignment, cycle, cycleInfo, assignmentProof, approvalRecord, assignmentProofPins));
  }
  return errors;
}

function validateAssignmentEvidence(input) {
  const cycle = input?.cycle || {};
  const info = parseCycle(cycle);
  const errors = [...info.errors, ...validateAssignment(input?.assignment, info, cycle, input?.assignmentProof, input?.approval, input?.assignmentProofPins)];
  if (input?.assignmentProof && input?.stateReadback &&
      input.stateReadback.preimageSHA256 !== input.assignmentProof.approval?.preimage)
    errors.push(issue('assignment-proof-state-preimage-mismatch', 'Installed state readback must use the exact preimage released by Root approval.'));
  return errors;
}

function verifyHash(label, value, errors) {
  if (typeof value !== 'string' || !SHA256.test(value)) errors.push(issue(`${label}-pin-invalid`, `${label} must be a lowercase SHA-256 digest.`));
}

function verifyApproval(approval, cycle, errors) {
  if (!approval || typeof approval !== 'object') {
    errors.push(issue('approval-missing', 'Accepted Root approval evidence is required.'));
    return;
  }
  verifyHash('approval', approval.sha256, errors);
  if (approval.accepted !== true) errors.push(issue('approval-not-accepted', 'Approval must be explicitly accepted.'));
  if (Date.parse(approval.cycleUTC) !== Date.parse(cycle.nextUTC)) errors.push(issue('approval-cycle-mismatch', 'Approval cycle UTC does not match the supplied cycle.'));
  if (approval.firstSequence !== cycle.firstSequence) errors.push(issue('approval-sequence-mismatch', 'Approval first sequence does not match the supplied cycle.'));
}

function verifyRoles(roles, cycle, errors) {
  if (!Array.isArray(roles) || roles.length !== ROLE_NAMES.length) {
    errors.push(issue('roles-missing', 'Exactly three ordered role records are required.'));
    return;
  }
  let priorEnd = -Infinity;
  const cycleStart = Date.parse(cycle.nextUTC);
  const pinKeys = ['receiptSHA256', 'readbackSHA256', 'publicationSHA256', 'operationReceiptSHA256', 'archiveSHA256'];
  roles.forEach((role, index) => {
    const name = ROLE_NAMES[index];
    if (role.role !== name) errors.push(issue('role-order-mismatch', `Position ${index + 1} must be ${name}.`));
    if (role.sequence !== cycle.firstSequence + index)
      errors.push(issue('role-sequence-mismatch', `${name} must use sequence ${cycle.firstSequence + index}.`));
    if (!role.owner || typeof role.owner !== 'string') errors.push(issue('role-owner-missing', `${name} requires its supplied actual owner.`));
    const start = Date.parse(role.startUTC), end = Date.parse(role.endUTC);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end < start)
      errors.push(issue('role-time-invalid', `${name} requires valid ordered startUTC and endUTC.`));
    else {
      if (Number.isFinite(cycleStart) && start < cycleStart)
        errors.push(issue('role-before-cycle', `${name} starts before the supplied ABT cycle begins.`));
      if (start < priorEnd) errors.push(issue('role-time-order-mismatch', `${name} starts before the preceding role completed.`));
      priorEnd = end;
    }
    for (const key of pinKeys) verifyHash(`${name}-${key}`, role[key], errors);
    for (const key of ['readbackPath', 'receiptPath', 'publicationPath', 'operationReceipt', 'archive']) {
      if (typeof role[key] !== 'string' || !role[key]) errors.push(issue('role-path-missing', `${name} requires ${key}.`));
    }
  });
}

function verifyApiPins(apiPins, errors) {
  if (!apiPins || typeof apiPins !== 'object' || !apiPins.modules || typeof apiPins.modules !== 'object') {
    errors.push(issue('api-pin-manifest-missing', 'Supply the exact pinned module map and verification count.'));
    return;
  }
  const count = Object.keys(apiPins.modules).length;
  if (!count || apiPins.pinnedCount !== count || apiPins.verifiedCount !== count)
    errors.push(issue('api-pin-count-mismatch', 'Pinned and verified counts must equal the module map size.'));
  for (const [name, digest] of Object.entries(apiPins.modules)) verifyHash(`api-module-${name}`, digest, errors);
  verifyHash('api-pin-manifest', apiPins.manifestSHA256, errors);
}

function verifyRootReadback(root, errors) {
  if (!root || root.target !== 'Root.html' || root.method !== 'manager.store.read(target)') {
    errors.push(issue('root-managed-readback-invalid', 'Root evidence must use manager.store.read(target) on Root.html.'));
    return;
  }
  verifyHash('root-preimage', root.preimage?.sha256, errors);
  verifyHash('root-installed', root.installed?.sha256, errors);
  if (!Number.isSafeInteger(root.preimage?.revision) || root.installed?.revision !== root.preimage.revision + 1)
    errors.push(issue('root-revision-transition-invalid', 'Installed Root revision must increment the managed preimage by one.'));
}

function verifyStateReadback(state, errors) {
  const plainJsonMethod = state?.method === 'fs.readFileSync + JSON.parse' ||
    state?.method === "fs.readFileSync('management/state.json') + JSON.parse";
  if (!state || state.path !== 'management/state.json' || !plainJsonMethod)
    errors.push(issue('state-plain-json-method-invalid', 'State readback must use fs.readFileSync + JSON.parse on management/state.json.'));
  verifyHash('state-preimage', state?.preimageSHA256, errors);
  verifyHash('state-installed', state?.installedSHA256, errors);
  if (JSON.stringify(state?.changedFields) !== JSON.stringify(STATE_FIELDS))
    errors.push(issue('state-field-scope-invalid', `State CAS must change exactly: ${STATE_FIELDS.join(', ')}.`));
  if (state?.exactTargetValuesReadBack !== true || state?.otherTopLevelFieldsUnchanged !== true)
    errors.push(issue('state-readback-incomplete', 'Exact target values and unrelated top-level values must both be verified.'));
}

function structuredSyncDisposition(value) {
  if (value && typeof value === 'object' && !Array.isArray(value)) return structuredClone(value);
  // Missing sync evidence must stay explicit. A later cycle cannot infer its
  // outcome from an earlier administrator's record.
  return { status: 'unreported' };
}

function validatePrepublicationEvidence(input) {
  input = input || {};
  const cycle = input.cycle || {};
  const errors = [];
  const cycleInfo = parseCycle(cycle);
  errors.push(...cycleInfo.errors, ...validateAssignment(input?.assignment, cycleInfo, cycle, input?.assignmentProof, input?.approval, input?.assignmentProofPins));
  verifyApproval(input.approval, cycle, errors);
  verifyRoles(input.roles, cycle, errors);
  verifyApiPins(input.apiPins, errors);
  verifyRootReadback(input.rootReadback, errors);
  verifyStateReadback(input.stateReadback, errors);
  if (![0,1].includes(input.usage?.queryCount))
    errors.push(issue('usage-evidence-invalid', 'Supply an explicit usage query count; never infer a sample.'));
  if (input.usage?.queryCount > 0 && (!input.usage.source || input.usage.sequence !== cycle.firstSequence + 1))
    errors.push(issue('usage-sample-unbound', 'A recorded usage sample needs its source path and sequence.'));
  if (input.observedUTC !== undefined && !Number.isFinite(Date.parse(input.observedUTC)))
    errors.push(issue('observation-time-invalid', 'observedUTC must be supplied and parseable when present.'));
  return errors;
}

// The scheduled cycle start is stored in cycle.nextUTC. The next review is
// one hour later. The same object belongs in both closeout and readback.
function nextHourlyCycle(cycle) {
  const { errors } = parseCycle(cycle);
  if (errors.length || !Number.isFinite(Date.parse(cycle.nextUTC)) ||
      !Number.isSafeInteger(cycle.firstSequence + 5)) throw new Error('Invalid hourly cycle');
  const next = new Date(Date.parse(cycle.nextUTC) + 3600000);
  const local = new Date(next.getTime() - 6 * 3600000).toISOString();
  const first = cycle.firstSequence + 3;
  return {
    cycle: local.slice(0, 13).replace('T', ' ') + ':00 ABT',
    nextUTC: next.toISOString().replace('.000Z', 'Z'),
    nextRoleSequence: first,
    orderedRoleSequences: [first, first + 1, first + 2],
    usageSample: 'one after verified Conformance',
    comparePerformanceSequence: cycle.firstSequence + 1,
  };
}

function buildHourlyAdminCloseout(input) {
  const errors = validatePrepublicationEvidence(input);
  if (errors.length) {
    const error = new Error(`Hourly closeout rejected: ${errors.map(x => x.code).join(', ')}`);
    error.issues = errors;
    throw error;
  }
  const out = {
    schema: 1,
    state: 'readback-verified',
    cycle: input.cycle.label,
    nextCycle: nextHourlyCycle(input.cycle),
    administrator: input.assignment.owner,
    roleSequences: [input.cycle.firstSequence, input.cycle.firstSequence + 1, input.cycle.firstSequence + 2],
    roles: structuredClone(input.roles),
    approval: structuredClone(input.approval),
    usage: structuredClone(input.usage),
    apiPins: structuredClone(input.apiPins),
    rootReadback: structuredClone(input.rootReadback),
    stateReadback: structuredClone(input.stateReadback),
    parentDirectoryFsync: structuredSyncDisposition(input.parentDirectoryFsync),
    stagedFileFsync: structuredSyncDisposition(input.stagedFileFsync),
  };
  const assignmentAuthorization = assignmentAuthorizationSummary(input.assignmentProof);
  if (assignmentAuthorization) out.assignmentAuthorization = { ...assignmentAuthorization, pins: structuredClone(input.assignmentProofPins) };
  if (typeof input.correctionOwner === 'string' && input.correctionOwner) out.correctionOwner = input.correctionOwner;
  // This field is intentionally omitted unless supplied by the caller as observed evidence.
  if (input.observedUTC !== undefined) out.observedUTC = input.observedUTC;
  return out;
}

function buildHourlyAdminPlan({ assignment, cycle, assignmentProof, assignmentProofPins, approval }) {
  const info = parseCycle(cycle);
  const errors = [...info.errors, ...validateAssignment(assignment, info, cycle, assignmentProof, approval, assignmentProofPins)];
  if (errors.length) {
    const error = new Error(`Hourly plan rejected: ${errors.map(x => x.code).join(', ')}`);
    error.issues = errors;
    throw error;
  }
  const roleSequences = [cycle.firstSequence, cycle.firstSequence + 1, cycle.firstSequence + 2];
  if (cycle.roleSequences && JSON.stringify(cycle.roleSequences) !== JSON.stringify(roleSequences)) {
    const error = new Error('Hourly plan rejected: role-sequence-plan-mismatch');
    error.issues = [issue('role-sequence-plan-mismatch', `Expected ${roleSequences.join(', ')}.`)];
    throw error;
  }
  const plan = {
    schema: 1,
    state: 'planned-prepublication',
    cycle: cycle.label,
    administrator: assignment.owner,
    nextUTC: cycle.nextUTC,
    firstSequence: cycle.firstSequence,
    roleSequences,
    resultEvidence: { state: 'not-yet-observed' },
  };
  const assignmentAuthorization = assignmentAuthorizationSummary(assignmentProof);
  if (assignmentAuthorization) plan.assignmentAuthorization = { ...assignmentAuthorization, pins: structuredClone(assignmentProofPins) };
  return plan;
}

function verifyHourlyAdminCloseout(closeout, { assignment, cycle, closeoutSHA256, correction, evidence } = {}) {
  cycle = cycle || {};
  const errors = [];
  const cycleInfo = parseCycle(cycle || {});
  errors.push(...cycleInfo.errors, ...validateAssignment(assignment, cycleInfo, cycle, evidence?.assignmentProof, evidence?.approval, evidence?.assignmentProofPins));
  if (closeout?.administrator !== assignment?.owner)
    errors.push(issue('administrator-owner-mismatch', 'Closeout administrator must equal the supplied actual assignment.'));
  if (closeout?.cycle !== cycle?.label)
    errors.push(issue('closeout-cycle-mismatch', 'Closeout cycle does not match the supplied cycle.'));
  if (Object.hasOwn(closeout || {}, 'auto51ReadAttempt'))
    errors.push(issue('unsupported-auto51-read-attempt', 'Do not copy a probe result; record only verified Root managed reads and the plain-JSON state method.'));
  if (correction) {
    if (!SHA256.test(closeoutSHA256 || '') || correction.binds?.closeoutSHA256 !== closeoutSHA256)
      errors.push(issue('correction-binding-invalid', 'Correction must bind the exact closeout bytes.'));
    if (correction.corrections?.administrator?.recorded !== closeout?.administrator ||
        correction.corrections?.auto51ReadAttempt?.recordedInCloseout === undefined)
      errors.push(issue('correction-does-not-match-closeout', 'Bound correction does not identify this closeout defect.'));
    errors.push(issue('correction-requires-rebuild', 'A bound erratum documents defects; regenerate a clean closeout before publication.'));
  }
  // Rebuild from independently read evidence. Never take the candidate's
  // own role hashes or readback values as their expected values.
  const expected = { ...evidence, assignment, cycle };
  const invalid = validatePrepublicationEvidence(expected);
  errors.push(...invalid);
  if (!invalid.length && !isDeepStrictEqual(closeout, buildHourlyAdminCloseout(expected)))
    errors.push(issue('closeout-evidence-mismatch', 'Candidate differs from the verified readback evidence.'));
  return { ok: errors.length === 0, issues: errors };
}

module.exports = {
  nextHourlyCycle,
  STATE_FIELDS,
  ROLE_NAMES,
  buildHourlyAdminCloseout,
  buildHourlyAdminPlan,
  parseCycle,
  validatePrepublicationEvidence,
  validateAssignmentEvidence,
  verifyHourlyAdminCloseout,
};
