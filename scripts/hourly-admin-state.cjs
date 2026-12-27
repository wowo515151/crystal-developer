'use strict';

const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { dirname, resolve } = require('node:path');
const { isDeepStrictEqual } = require('node:util');
const { STATE_FIELDS, ROLE_NAMES, nextHourlyCycle } = require('./hourly-admin-closeout.cjs');

// Validate the bytes to be installed, independently of the runner's declared changes.
function verifyHourlyTransition(beforeBytes, candidateBytes, approval) {
  const digest = createHash('sha256').update(beforeBytes).digest('hex');
  assert.equal(digest, approval.preimage);
  const before = JSON.parse(beforeBytes);
  const after = JSON.parse(candidateBytes);
  assert.equal(before.next_hourly_review_utc, approval.cycle);
  assert.equal(before.next_role_sequence, approval.firstSequence);
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  const changed = [...keys].filter(key => !isDeepStrictEqual(before[key], after[key]));
  assert.deepEqual(changed.sort(), [...STATE_FIELDS].sort(), 'Expected all four hourly fields only');

  const latest = after.hourly_admin_latest;
  const history = after.hourly_admin_history;
  assert.equal(history.length, before.hourly_admin_history.length + 1);
  assert.deepEqual(history.slice(0, -1), before.hourly_admin_history);
  const row = history.at(-1);
  const current = before.hourly_admin_latest.nextCycle;
  assert.equal(latest.cycle, current.cycle);
  assert.equal(latest.statePreimageSHA256, digest);
  assert.equal(row.cycle, latest.cycle);
  assert.ok(latest.closeout);
  assert.equal(row.closeout, latest.closeout);
  const next = nextHourlyCycle({ label: current.cycle, nextUTC: approval.cycle, firstSequence: approval.firstSequence });
  assert.deepEqual(latest.nextCycle, next);
  assert.deepEqual(row.nextCycle, next);
  assert.equal(after.next_hourly_review_utc, next.nextUTC);
  assert.equal(after.next_role_sequence, next.nextRoleSequence);
  assert.equal(latest.roles.length, ROLE_NAMES.length);
  assert.equal(row.roles.length, ROLE_NAMES.length);
  ROLE_NAMES.forEach((role, i) => {
    const approved = approval.approvedRoleReadbacks[i];
    assert.equal(approved.seq, approval.firstSequence + i);
    for (const entry of [latest.roles[i], row.roles[i]]) {
      assert.equal(entry.role, role);
      assert.equal(entry.sequence, approved.seq);
      assert.equal(entry.owner, approved.owner);
    }
    assert.equal(latest.roles[i].receiptSHA256, approved.receiptSHA256);
    assert.equal(latest.roles[i].readbackSHA256, approved.sha256);
  });
  const usage = latest.usage;
  assert.deepEqual(row.usage, usage);
  assert.equal(usage.queryCount, 1);
  assert.equal(usage.source, approval.approvedRoleReadbacks[1].receipt);
  assert.equal(usage.sequence, approval.firstSequence + 1);
  for (const [key, value] of Object.entries(approval.usage)) assert.deepEqual(usage[key], value, key);
  return next;
}

function writeNewWithReadback(handoff, file, contents) {
  if (!handoff || typeof handoff.writeNew !== 'function' || typeof handoff.directory !== 'string')
    throw new TypeError('A managed handoff with writeNew and directory is required.');
  if (typeof file !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9_.-]{0,120}$/.test(file))
    throw new TypeError('A safe managed handoff filename is required.');
  if (!Buffer.isBuffer(contents) && !(contents instanceof Uint8Array) && typeof contents !== 'string')
    throw new TypeError('Staged content must be raw bytes or a string; serialize JSON explicitly before staging.');
  const expected = Buffer.from(contents);
  const directory = resolve(handoff.directory);
  const target = resolve(directory, file);
  if (dirname(target) !== directory) throw new Error('Staged path escaped its managed handoff.');
  handoff.writeNew(file, expected);
  const actual = readFileSync(target);
  const expectedSHA256 = createHash('sha256').update(expected).digest('hex');
  const actualSHA256 = createHash('sha256').update(actual).digest('hex');
  assert.ok(actual.equals(expected), `Staged file readback mismatch for ${file}: expected ${expectedSHA256}, received ${actualSHA256}`);
  return { path: target, byteLength: actual.length, sha256: actualSHA256 };
}

module.exports = { verifyHourlyTransition, writeNewWithReadback };
