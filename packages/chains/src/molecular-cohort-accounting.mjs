const terminals = new Set([
  'completed', 'duplicate', 'unavailable', 'ineligible', 'identity-conflict',
  'unsupported', 'software-failure', 'cancelled', 'pending'
]);
const dimensions = new Set([2, 3, null]);

function invariant(value, code) {
  if (!value) throw Object.assign(new Error(code), { code });
}

/**
 * Validate and account an explicit ordered request cohort. This is a data-only
 * reader: it neither resolves labels nor calls a provider or execution method.
 * Each row has one terminal disposition, while acquisition and execution stage
 * counts remain independent so a retrieved 2D record is not confused with a
 * software failure or a missing provider response.
 */
export function accountMolecularCohort(requestIds, rows) {
  invariant(Array.isArray(requestIds) && requestIds.length >= 1 && requestIds.length <= 16, 'COHORT_SIZE');
  invariant(Array.from({ length: requestIds.length }, (_, index) => Object.hasOwn(requestIds, index) &&
    typeof requestIds[index] === 'string' && requestIds[index].length > 0 && requestIds[index].length <= 96).every(Boolean), 'REQUEST_ID');
  invariant(new Set(requestIds).size === requestIds.length, 'DUPLICATE_REQUEST_ID');
  invariant(Array.isArray(rows) && rows.length === requestIds.length, 'ROW_DENOMINATOR');

  const byId = new Map();
  for (const [index, row] of rows.entries()) {
    invariant(row && typeof row === 'object' && row.requestId === requestIds[index], 'ORDER_OR_IDENTITY');
    invariant(terminals.has(row.disposition), 'UNKNOWN_DISPOSITION');
    invariant(Object.hasOwn(row, 'dimension') && dimensions.has(row.dimension), 'DIMENSION');
    invariant(typeof row.retrieved === 'boolean' && typeof row.identity === 'string' &&
      ['matched', 'conflict', 'not-checked'].includes(row.identity), 'SOURCE_STATE');
    invariant(typeof row.eligible === 'boolean' && typeof row.attempted === 'boolean' &&
      typeof row.completed === 'boolean', 'STAGE_STATE');
    invariant(row.retrieved || row.identity === 'not-checked', 'IDENTITY_WITHOUT_SOURCE');
    invariant(row.identity !== 'matched' && row.identity !== 'conflict' || row.retrieved, 'IDENTITY_WITHOUT_SOURCE');
    invariant(row.identity !== 'conflict' || row.disposition === 'identity-conflict', 'IDENTITY_DISPOSITION');
    invariant(!row.completed || row.attempted, 'COMPLETED_WITHOUT_ATTEMPT');
    invariant(!row.attempted || row.eligible, 'ATTEMPTED_INELIGIBLE');
    invariant(!row.eligible || (row.retrieved && row.dimension === 3 && row.identity === 'matched'), 'ELIGIBILITY_BINDING');
    invariant(row.retrieved || row.dimension === null, 'DIMENSION_WITHOUT_RETRIEVAL');
    invariant(row.identity !== 'conflict' || row.retrieved, 'IDENTITY_CONFLICT_WITHOUT_SOURCE');
    const noAttempt = !row.attempted && !row.completed;
    switch (row.disposition) {
      case 'completed':
        invariant(row.retrieved && row.dimension === 3 && row.identity === 'matched' && row.eligible && row.attempted && row.completed,
          'COMPLETION_DISPOSITION');
        break;
      case 'software-failure':
        invariant(row.retrieved && row.dimension === 3 && row.identity === 'matched' && row.eligible && row.attempted && !row.completed,
          'FAILURE_DISPOSITION');
        break;
      case 'identity-conflict':
        invariant(row.retrieved && row.identity === 'conflict' && !row.eligible && noAttempt, 'IDENTITY_DISPOSITION');
        break;
      case 'unavailable':
        invariant(!row.retrieved && row.dimension === null && row.identity === 'not-checked' && !row.eligible && noAttempt,
          'UNAVAILABLE_DISPOSITION');
        break;
      case 'ineligible':
      case 'unsupported':
        invariant(row.retrieved && row.identity === 'matched' && !row.eligible && noAttempt,
          'SOURCE_EXCLUSION_DISPOSITION');
        break;
      case 'duplicate':
        invariant(!row.retrieved && row.dimension === null && row.identity === 'not-checked' && !row.eligible && noAttempt &&
          typeof row.duplicateOf === 'string' && byId.has(row.duplicateOf), 'DUPLICATE_REFERENCE');
        break;
      case 'cancelled':
        invariant(!row.completed && (!row.attempted || row.eligible), 'CANCELLED_DISPOSITION');
        break;
      case 'pending':
        invariant(noAttempt, 'PENDING_DISPOSITION');
        break;
    }
    invariant(row.disposition === 'duplicate' || row.duplicateOf === undefined, 'UNEXPECTED_DUPLICATE_REFERENCE');
    byId.set(row.requestId, row);
  }

  const count = predicate => rows.filter(predicate).length;
  const dispositions = Object.fromEntries([...terminals].map(value => [value, count(row => row.disposition === value)]));
  invariant(Object.values(dispositions).reduce((sum, value) => sum + value, 0) === requestIds.length, 'TERMINAL_PARTITION');
  return Object.freeze({
    requested: requestIds.length,
    retrieved: count(row => row.retrieved),
    dimensions: Object.freeze({ '2d': count(row => row.retrieved && row.dimension === 2),
      '3d': count(row => row.retrieved && row.dimension === 3), unknown: count(row => row.retrieved && row.dimension === null) }),
    identityMatched: count(row => row.retrieved && row.identity === 'matched'),
    identityConflicts: count(row => row.retrieved && row.identity === 'conflict'),
    eligible: count(row => row.eligible),
    attempted: count(row => row.attempted),
    completed: count(row => row.completed),
    dispositions: Object.freeze(dispositions),
    orderedRequestIds: Object.freeze([...requestIds])
  });
}

/** Selection inventory validation only; labels remain caller supplied evidence. */
export function validateMolecularSelectionGroups(groups) {
  invariant(Array.isArray(groups) && groups.length === 2, 'GROUP_COUNT');
  invariant(groups[0]?.id === 'discovery' && groups[1]?.id === 'holdout', 'GROUP_ORDER');
  const all = new Set();
  for (const group of groups) {
    invariant(Array.isArray(group.records) && group.records.length >= 1 && group.records.length <= 16, 'GROUP_SIZE');
    for (const record of group.records) {
      invariant(record && typeof record.cid === 'string' && /^[1-9]\d{0,9}$/.test(record.cid) &&
        typeof record.label === 'string' && record.label.length > 0, 'SELECTION_RECORD');
      invariant(!all.has(record.cid), 'CROSS_GROUP_DUPLICATE');
      all.add(record.cid);
    }
  }
  return true;
}
