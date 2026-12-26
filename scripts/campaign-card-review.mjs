import assert from 'node:assert/strict';
import { reviewHoldHistory } from './campaign-hold-review.mjs';

// Private audit inputs only. Never serialize the ledger to a tester or issue a task.
const domains = { PV: 'photovoltaic absorber', TE: 'thermoelectric material',
  ceramic: 'structural ceramic' };
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) && !/^([a-f0-9])\1+$/.test(value);
const instant = value => Number.isSafeInteger(value) && value > 0;
function exact(value, keys) {
  assert.equal(Object.getPrototypeOf(value), Object.prototype);
  assert.deepEqual(Object.keys(value).sort(), keys.split(' ').sort());
}

// Inspect a completed interval. Independent pins and the original ledger must
// come from separate trusted custody. A caller can forge both.
export function reviewCampaignCards(pins, events, bundle, now, maxAge) {
  try {
    const { release, custody, campaign, assignments } = pins;
    exact(bundle, 'campaign preflight start end sessions');
    assert.ok(digest(campaign) && bundle.campaign === campaign);
    assert.ok(instant(bundle.preflight) && instant(bundle.start) && instant(bundle.end));
    assert.ok(bundle.preflight < bundle.start && bundle.start < bundle.end && bundle.end <= now);
    assert.ok(Array.isArray(events) && events.length <= 512);
    for (const row of events) {
      for (const key of ['queued', 'inFlight']) if (Object.hasOwn(row, key)) assert.equal(row[key], 0);
      if (Object.hasOwn(row, 'passed')) assert.equal(row.passed, true);
      if (Object.hasOwn(row, 'exclusive')) assert.equal(row.exclusive, true);
      if (Object.hasOwn(row, 'release')) assert.deepEqual(row.release, release);
    }
    const through = at => events.filter(row => row.at <= at);
    const initial = reviewHoldHistory(release, custody, through(bundle.preflight), bundle.preflight, maxAge);
    const terminal = reviewHoldHistory(release, custody, events, now, maxAge);
    assert.ok(initial.consistent && terminal.consistent && initial.observedAt === bundle.preflight);
    assert.ok(terminal.observedAt >= bundle.end && bundle.end < initial.expiresAt);
    // One immutable window: any later grant, renewal or interruption needs a new review.
    for (const row of events) if (row.at > bundle.preflight) assert.equal(row.kind, 'witness');

    exact(assignments, 'PV TE ceramic');
    assert.ok(Array.isArray(bundle.sessions) && bundle.sessions.length === 3);
    const ids = new Set([campaign, custody.lease, custody.session, custody.owner]);
    const visited = new Set();
    for (const session of bundle.sessions) {
      exact(session, 'domain task tester role session variant assignedAt disclosedAt discoveryAt startedAt finishedAt deadline freshContext card');
      const { domain, card } = session;
      assert.ok(typeof domain === 'string' && Object.hasOwn(domains, domain) && !visited.has(domain));
      visited.add(domain);
      const assignment = assignments[domain];
      exact(assignment, 'task tester session variant budgetMs assignedAt disclosedAt');
      assert.equal(session.role, 'tester');
      assert.equal(session.freshContext, true);
      for (const field of ['tester', 'session', 'task', 'variant']) {
        const id = session[field];
        assert.ok(digest(id) && id === assignment[field] && !ids.has(id));
        ids.add(id);
      }
      exact(card, 'objective url constraints');
      assert.equal(card.objective, 'Study performance and manufacturability for this material class: ' +
        domains[domain] + '. Explain the evidence and any unresolved limitations.');
      assert.equal(card.url, release.origin + release.base);
      const c = card.constraints;
      exact(c, 'budgetMs cost package replay');
      assert.deepEqual(c, { budgetMs: assignment.budgetMs, cost: true, package: true, replay: true });
      assert.ok(instant(c.budgetMs));
      for (const k of ['assignedAt', 'disclosedAt', 'discoveryAt', 'startedAt', 'finishedAt', 'deadline'])
        assert.ok(instant(session[k]));
      assert.equal(session.assignedAt, assignment.assignedAt);
      assert.equal(session.disclosedAt, assignment.disclosedAt);
      assert.ok(bundle.start <= session.assignedAt && session.assignedAt < session.disclosedAt);
      assert.equal(session.startedAt, session.disclosedAt);
      assert.equal(session.discoveryAt, session.disclosedAt);
      assert.equal(session.deadline, session.disclosedAt + c.budgetMs);
      assert.ok(session.deadline < initial.expiresAt && session.finishedAt > session.startedAt &&
        session.finishedAt <= session.deadline && session.finishedAt <= bundle.end);
    }
    return { consistent: true, authorized: false, domains: visited.size };
  } catch {
    return { consistent: false, authorized: false };
  }
}
