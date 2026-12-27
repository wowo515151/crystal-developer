'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { verifyHourlyTransition, writeNewWithReadback } = require('./hourly-admin-state.cjs');
const { nextHourlyCycle, ROLE_NAMES } = require('./hourly-admin-closeout.cjs');

test('the scheduled time cannot advance while latest or history still reports the old sample', () => {
  const firstSequence = 419;
  const cycle = '2026-12-27T10:00:00Z';
  const label = '2026-12-27 04:00 ABT';
  const old = { usage: { sequence: 417 }, nextCycle: { cycle: label } };
  const before = {
    next_hourly_review_utc: cycle, next_role_sequence: firstSequence,
    hourly_admin_latest: old, hourly_admin_history: [old], unrelated: true,
  };
  const bytes = Buffer.from(JSON.stringify(before));
  const preimage = createHash('sha256').update(bytes).digest('hex');
  const nextCycle = nextHourlyCycle({ label, firstSequence, nextUTC: cycle });
  const roles = ROLE_NAMES.map((role, i) => ({
    role, owner: '/root/' + role.toLowerCase() + '04', sequence: firstSequence + i,
    receiptSHA256: String(i).repeat(64), readbackSHA256: String(i + 3).repeat(64),
  }));
  const approvedRoleReadbacks = roles.map(r => ({
    seq: r.sequence, owner: r.owner, receipt: r.role + '/receipt.json',
    receiptSHA256: r.receiptSHA256, sha256: r.readbackSHA256,
  }));
  const usage = { sequence: 420, usedPercent: 5 };
  const approval = { cycle, firstSequence, preimage, approvedRoleReadbacks, usage };
  const latest = {
    cycle: label, statePreimageSHA256: preimage, closeout: 'cycle/closeout.json',
    roles, usage: { ...usage, source: approvedRoleReadbacks[1].receipt, queryCount: 1 }, nextCycle,
  };
  const scheduled = { ...before, next_hourly_review_utc: nextCycle.nextUTC, next_role_sequence: nextCycle.nextRoleSequence };
  const installed = { ...scheduled, hourly_admin_latest: latest, hourly_admin_history: [old, latest] };
  const check = state => verifyHourlyTransition(bytes, JSON.stringify(state), approval);
  assert.deepEqual(check(installed), nextCycle);
  assert.throws(() => check(scheduled), /all four hourly fields/);
  assert.throws(() => check({ ...installed, unrelated: false }), /all four hourly fields/);
  assert.throws(() => check({ ...installed, hourly_admin_history: [latest] }));
  assert.throws(() => check({ ...installed, hourly_admin_latest: { ...latest, usage: old.usage } }));
  assert.throws(() => check({ ...installed, hourly_admin_history: [old, { ...latest, usage: old.usage }] }));
});

test('staged raw bytes are read back exactly and Buffer JSON serialization is rejected', t => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'hourly-admin-stage-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const expected = Buffer.from('{"hourly_admin_latest":{"cycle":"2026-12-27 05:00 ABT"}}\n');
  const correct = {
    directory,
    writeNew(file, contents) { fs.writeFileSync(path.join(directory, file), contents, { flag: 'wx' }); },
  };
  const receipt = writeNewWithReadback(correct, 'state-staged.json', expected);
  assert.equal(receipt.byteLength, expected.length);
  assert.equal(receipt.sha256, createHash('sha256').update(expected).digest('hex'));

  const injectedDirectory = path.join(directory, 'injected');
  fs.mkdirSync(injectedDirectory);
  const injected = {
    directory: injectedDirectory,
    writeNew(file, contents) { fs.writeFileSync(path.join(injectedDirectory, file), JSON.stringify(contents), { flag: 'wx' }); },
  };
  assert.throws(() => writeNewWithReadback(injected, 'state-staged.json', expected), /Staged file readback mismatch/);
});
