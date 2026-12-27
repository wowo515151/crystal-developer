import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { accountMolecularCohort, validateMolecularSelectionGroups } from '../packages/chains/src/molecular-cohort-accounting.mjs';
import { validateChainACids } from '../packages/chains/src/chain-a-study.ts';

const selection = JSON.parse(readFileSync(new URL('./fixtures/molecular-selection-cohorts.json', import.meta.url), 'utf8'));

test('retained CID baseline uses the existing explicit selection contract and preserves known labels', () => {
  assert.equal(validateMolecularSelectionGroups(selection.retainedCIDBaseline.groups), true);
  for (const group of selection.retainedCIDBaseline.groups)
    assert.deepEqual(validateChainACids(group.records.map(record => record.cid)), group.records.map(record => record.cid));
  assert.deepEqual(selection.retainedCIDBaseline.groups.map(group => group.records.map(record => record.cid)), [
    ['962', '702', '241'], ['5234', '223', '123591']
  ]);
  assert.equal(selection.retainedCIDBaseline.independentHoldoutAvailable, false);
});

test('two ordered query cohorts are distinct and stay explicitly unverified', () => {
  const groups = selection.queryGroups;
  assert.deepEqual(groups.map(group => group.id), ['discovery', 'holdout']);
  assert.ok(groups.every(group => group.queries.length <= 16 && group.queries.every(query =>
    typeof query.text === 'string' && query.text.length > 0 && typeof query.challengeTag === 'string')));
  const discovery = new Set(groups[0].queries.map(query => query.text.toLowerCase()));
  assert.equal(groups[1].queries.some(query => discovery.has(query.text.toLowerCase())), false);
  assert.equal(selection.selectionPolicy.queryTextIsNotIdentity, true);
  assert.equal(selection.selectionPolicy.assignCIDOnlyFromVerifiedProviderCandidate, true);
  assert.equal(selection.dimensionControls.some(control => control.requestedRecordType === '2d'), true);
  assert.equal(selection.dimensionControls.every(control => /actual selected source|Retain unknown/.test(control.interpretation)), true);
  assert.match(selection.independenceLimit, /does not claim independent acquired observations/);
});

test('accounting keeps dimensions, eligibility and terminal software outcomes separate', () => {
  const ids = ['request-a', 'request-b', 'request-c', 'request-d', 'request-e', 'request-f', 'request-g'];
  const rows = [
    { requestId: ids[0], retrieved: true, dimension: 3, identity: 'matched', eligible: true, attempted: true, completed: true, disposition: 'completed' },
    { requestId: ids[1], retrieved: true, dimension: 2, identity: 'matched', eligible: false, attempted: false, completed: false, disposition: 'ineligible' },
    { requestId: ids[2], retrieved: false, dimension: null, identity: 'not-checked', eligible: false, attempted: false, completed: false, disposition: 'unavailable' },
    { requestId: ids[3], retrieved: true, dimension: 3, identity: 'conflict', eligible: false, attempted: false, completed: false, disposition: 'identity-conflict' },
    { requestId: ids[4], retrieved: true, dimension: 3, identity: 'matched', eligible: false, attempted: false, completed: false, disposition: 'unsupported' },
    { requestId: ids[5], retrieved: true, dimension: 3, identity: 'matched', eligible: true, attempted: true, completed: false, disposition: 'software-failure' },
    { requestId: ids[6], retrieved: true, dimension: 3, identity: 'matched', eligible: true, attempted: false, completed: false, disposition: 'cancelled' }
  ];
  assert.deepEqual(accountMolecularCohort(ids, rows), {
    requested: 7, retrieved: 6, dimensions: { '2d': 1, '3d': 5, unknown: 0 }, identityMatched: 5,
    identityConflicts: 1, eligible: 3, attempted: 2, completed: 1,
    dispositions: { completed: 1, duplicate: 0, unavailable: 1, ineligible: 1,
      'identity-conflict': 1, unsupported: 1, 'software-failure': 1, cancelled: 1, pending: 0 },
    orderedRequestIds: ids
  });
});

test('duplicate, reorder, eligibility and denominator contradictions reject', () => {
  const base = [{ requestId: 'a', retrieved: true, dimension: 3, identity: 'matched', eligible: true,
    attempted: true, completed: true, disposition: 'completed' }];
  assert.throws(() => accountMolecularCohort(['a', 'a'], [...base, base[0]]), { code: 'DUPLICATE_REQUEST_ID' });
  assert.throws(() => accountMolecularCohort(['b'], base), { code: 'ORDER_OR_IDENTITY' });
  assert.throws(() => accountMolecularCohort(['a'], [{ ...base[0], dimension: 2 }]), { code: 'ELIGIBILITY_BINDING' });
  assert.throws(() => accountMolecularCohort(['a', 'b'], base), { code: 'ROW_DENOMINATOR' });
  assert.throws(() => validateMolecularSelectionGroups([{ id: 'discovery', records: [{ cid: '962', label: 'x' }] },
    { id: 'holdout', records: [{ cid: '962', label: 'x' }] }]), { code: 'CROSS_GROUP_DUPLICATE' });
});

test('missing dimensions, sparse positions and terminal-stage contradictions reject', () => {
  const valid = { requestId: 'a', retrieved: true, dimension: null, identity: 'not-checked', eligible: false,
    attempted: false, completed: false, disposition: 'pending' };
  assert.equal(accountMolecularCohort(['a'], [valid]).dimensions.unknown, 1);
  const missingDimension = { ...valid }; delete missingDimension.dimension;
  assert.throws(() => accountMolecularCohort(['a'], [missingDimension]), { code: 'DIMENSION' });
  const sparseIds = Array(1); sparseIds.length = 1;
  assert.throws(() => accountMolecularCohort(sparseIds, [valid]), { code: 'REQUEST_ID' });
  const sparseRows = Array(1); sparseRows.length = 1;
  assert.throws(() => accountMolecularCohort(['a'], sparseRows), { code: 'ORDER_OR_IDENTITY' });
  assert.throws(() => accountMolecularCohort(['a'], [{ ...valid, retrieved: false, identity: 'matched' }]),
    { code: 'IDENTITY_WITHOUT_SOURCE' });
  assert.throws(() => accountMolecularCohort(['a'], [{ ...valid, completed: true, disposition: 'pending' }]),
    { code: 'COMPLETED_WITHOUT_ATTEMPT' });
  assert.throws(() => accountMolecularCohort(['a'], [{ ...valid, retrieved: true, dimension: 3,
    identity: 'conflict', disposition: 'pending' }]), { code: 'IDENTITY_DISPOSITION' });
  assert.throws(() => accountMolecularCohort(['a'], [{ ...valid, disposition: 'duplicate', duplicateOf: 'a' }]),
    { code: 'DUPLICATE_REFERENCE' });
  const completedDuplicate = { requestId: 'b', retrieved: true, dimension: 3, identity: 'matched', eligible: true,
    attempted: true, completed: true, disposition: 'duplicate', duplicateOf: 'a' };
  assert.throws(() => accountMolecularCohort(['a', 'b'], [valid, completedDuplicate]), { code: 'DUPLICATE_REFERENCE' });
  assert.throws(() => accountMolecularCohort(['a'], [{ ...valid, retrieved: true, dimension: 3, identity: 'matched',
    attempted: true, disposition: 'ineligible' }]), { code: 'ATTEMPTED_INELIGIBLE' });
});

test('16 retained requests reject identity conflicts counted as pending while allowing unavailable deduplication', () => {
  const ids = Array.from({ length: 16 }, (_, index) => `retained-${index + 1}`);
  const rows = ids.map(requestId => ({ requestId, retrieved: false, dimension: null, identity: 'not-checked',
    eligible: false, attempted: false, completed: false, disposition: 'pending' }));
  rows[0] = { ...rows[0], retrieved: true, dimension: 3, identity: 'conflict' };
  assert.throws(() => accountMolecularCohort(ids, rows), { code: 'IDENTITY_DISPOSITION' });

  const unavailable = { requestId: 'original', retrieved: false, dimension: null, identity: 'not-checked',
    eligible: false, attempted: false, completed: false, disposition: 'unavailable' };
  const duplicate = { ...unavailable, requestId: 'repeat', disposition: 'duplicate', duplicateOf: 'original' };
  assert.equal(accountMolecularCohort(['original', 'repeat'], [unavailable, duplicate]).dispositions.duplicate, 1);
});
