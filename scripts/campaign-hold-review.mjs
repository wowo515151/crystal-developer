import assert from 'node:assert/strict';
import { assertPublisherArtifact } from './release-binding.mjs';

// The input is inert JSON observed by an independent auditor.
const checks = ['origin', 'api', 'model', 'import', 'witness'];
const losses = ['owner-lost', 'expired', 'drift', 'remediation', 'race', 'interrupted'];
function requireCondition(ok, message) {
  if (!ok) throw Error(message);
}
function label(v) {
  return typeof v === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(v);
}
function instant(v) {
  return Number.isSafeInteger(v) && v > 0;
}
function identity(v) {
  const fields = ['repository', 'ref', 'commit', 'runId', 'attempt', 'workflowPath',
    'artifactId', 'artifactSHA256', 'releaseId', 'releaseSHA256', 'inventorySHA256',
    'lockSHA256', 'dataSHA256', 'base', 'origin'];
  requireCondition(v && Object.keys(v).sort().join() === fields.sort().join(), 'identity shape');
  for (const k of fields) {
    const s = v[k];
    requireCondition(typeof s === 'string' && s.length > 0 && s.length <= 256, 'identity field');
    if (k.endsWith('SHA256')) requireCondition(/^[0-9a-f]{64}$/.test(s), 'digest');
  }
  requireCondition(/^[a-f0-9]{40}$/.test(v.commit) && label(v.releaseId) &&
    /^\/[\w-]+\/$/.test(v.base) && /^https:\/\/[a-z0-9-]+\.github\.io$/.test(v.origin), 'location or release');
  // Apply the existing publisher's repository, ref, run, attempt and artifact checks
  // to each separate grant. Identity comparisons below include the dataset pin.
  return v;
}

// Process caller-supplied JSON observations only. Never create or release a hold.
export function reviewHoldHistory(expected, custody, events, now, maxAge) {
  const denied = reason => ({ consistent: false, reason, authorized: false });
  try {
    requireCondition(instant(now) && instant(maxAge) && Array.isArray(events) &&
      events.length > 0 && events.length <= 512, 'window');
    identity(expected);
    requireCondition(custody && ['owner', 'session', 'lease'].every(k => label(custody[k])), 'custody pin');
    const seen = new Set(), sessions = new Set();
    let hold, last = 0, progress = 0, drainedAt, witness, invalid = false;
    for (const row of events) {
      const { kind, at, owner, session, lease } = row;
      requireCondition(instant(at) && last < at && at <= now, 'time order');
      last = at;
      requireCondition(label(owner) && label(session) && label(lease), 'missing custody');
      requireCondition(row.blocked === false, 'unresolved hold');
      if (kind === 'grant') {
        requireCondition(!hold && !seen.has(lease) && !sessions.has(session), 'overlap or replay');
        requireCondition(instant(row.until) && row.until > at && row.exclusive === true, 'invalid grant');
        assertPublisherArtifact(row.publisher, identity(row.release));
        requireCondition(!row.release.ref.includes('..') && !row.release.ref.endsWith('/') &&
          !row.release.ref.includes('//') && !row.release.repository.split('/').some(x => /^\.+$/.test(x)), 'ref');
        requireCondition(row.release.base === '/' + row.release.repository.split('/')[1] + '/' &&
          row.release.origin === 'https://' + row.release.repository.split('/')[0].toLowerCase() + '.github.io', 'origin');
        seen.add(lease);
        sessions.add(session);
        hold = { owner, session, lease, release: row.release, until: row.until };
        invalid = false;
        progress = 0;
        continue;
      }
      requireCondition(hold && owner === hold.owner && session === hold.session && lease === hold.lease, 'custody changed');
      if (kind === 'cleanup') {
        requireCondition(row.confirmed === true && row.holdCleared === true &&
          row.sessionsClosed === true && row.resultsDiscarded === true, 'cleanup missing');
        hold = undefined;
        continue;
      }
      requireCondition(!invalid, 'cleanup required');
      if (losses.includes(kind)) {
        if (kind === 'expired') requireCondition(at >= hold.until, 'premature expiry');
        invalid = true;
        continue;
      }
      requireCondition(at < hold.until, 'lease expired');
      if (kind === 'renew') {
        requireCondition(instant(row.until) && row.until > hold.until && row.exclusive === true, 'renewal');
        hold.until = row.until;
        continue;
      }
      requireCondition(row.queued === 0 && row.inFlight === 0 && row.exclusive === true, 'deployment race');
      if (kind === 'drain') {
        requireCondition(progress === 0, 'unexpected drain');
        drainedAt = at;
        progress++;
        continue;
      }
      requireCondition(progress > 0 && kind === checks[progress - 1] && row.passed === true, 'incomplete or unordered checks');
      requireCondition(row.freshSession === true && row.observedAt === at, 'stale observation');
      assert.deepEqual(identity(row.release), hold.release);
      if (kind === 'witness') witness = row;
      else progress++;
    }
    requireCondition(hold && !invalid && witness?.lease === hold.lease && events.at(-1).kind === 'witness' &&
      now < hold.until && now - drainedAt <= maxAge, 'no current witness');
    assert.deepEqual(hold.release, expected);
    for (const k of ['owner', 'session', 'lease']) assert.equal(hold[k], custody[k]);
    return { consistent: true, authorized: false, observedAt: witness.at, expiresAt: hold.until };
  } catch {
    return denied('evidence-withheld');
  }
}
