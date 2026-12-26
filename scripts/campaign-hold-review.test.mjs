import assert from 'node:assert/strict';
import test from 'node:test';
import { reviewHoldHistory } from './campaign-hold-review.mjs';

const release = { repository: 'example/sample', ref: 'refs/heads/main', commit: 'a'.repeat(40),
  runId: '10', attempt: '2', workflowPath: '.github/workflows/test.yml', artifactId: '12',
  artifactSHA256: '1'.repeat(64), releaseId: 'fixture', releaseSHA256: '2'.repeat(64),
  inventorySHA256: '3'.repeat(64), lockSHA256: '4'.repeat(64), dataSHA256: '5'.repeat(64),
  origin: 'https://example.github.io', base: '/sample/' };
const custody = { owner: 'reviewer', session: 'window-1', lease: 'lease-1' };
function trace(start = 100, binding = custody, identity = release) {
  const { repository, ref, commit, runId, attempt, artifactId, artifactSHA256, workflowPath } = identity;
  const publisher = { artifactId, artifactSHA256, workflowPath, event: 'workflow_dispatch',
    status: 'completed', conclusion: 'success', expired: false, archiveBytes: 20,
    source: { repository, ref, commit, workflowRunId: runId, workflowRunAttempt: attempt } };
  const stamp = (kind, offset) => ({ ...binding, kind, at: start + offset, exclusive: true, blocked: false });
  return [
    { ...stamp('grant', 0), until: start + 5, release: identity, publisher },
    { ...stamp('drain', 1), queued: 0, inFlight: 0 },
    { ...stamp('renew', 2), until: start + 15 },
    ...['origin', 'api', 'model', 'import', 'witness'].map((kind, i) => ({
      ...stamp(kind, i + 3), observedAt: start + i + 3, queued: 0, inFlight: 0,
      passed: true, freshSession: true, release: { ...identity } }))
  ];
}
const inspect = (events, now = 108, owner = custody) => reviewHoldHistory(release, owner, events, now, 8);
test('all checks and on-time renewal still give no deployment permission', () => {
  assert.deepEqual(inspect(trace()), { consistent: true, authorized: false, observedAt:107, expiresAt:115 });
});
test('exact identity and independent custody are mandatory', () => {
  for (const key of Object.keys(release)) {
    const rows = trace();
    delete rows[4].release[key];
    assert.equal(inspect(rows).consistent, false, key);
    assert.equal(inspect(trace(100, custody, { ...release, [key]: null })).consistent, false, key);
  }
  for (const key of Object.keys(custody)) {
    const rows = trace();
    delete rows[1][key];
    assert.equal(inspect(rows).consistent, false);
    assert.equal(inspect(trace(), 108, { ...custody, [key]: 'changed' }).consistent, false);
  }
});
test('drain, session, freshness, artifact, overlap and replacement checks', () => {
  for (const edit of [
    a => { a[1].queued = 1; }, a => { a[1].inFlight = 1; }, a => { a[7].queued = 2; },
    a => { a[6].freshSession = false; }, a => { a[0].publisher.expired = true; },
    a => { a[2].until = 105; }, a => { a[0].until = 102; }, a => { a[7].observedAt = 101; },
    a => { a[4].release.dataSHA256 = 'b'.repeat(64); }, a => { a[4].blocked = true; },
    a => { a[4].passed = false; }, a => { a[0].publisher.source.workflowRunAttempt = '1'; },
    a => { a[4].kind = 'grant'; }, a => { a.push(...trace(108, { ...custody, lease:'other', session:'other' })); }
  ]) {
    const rows = trace();
    edit(rows);
    assert.equal(inspect(rows, rows.at(-1).at + 1).consistent, false);
  }
  for (const i of [0,1,2,3,4,5,6,7]) assert.equal(inspect(trace().filter((_,j)=>j!==i)).consistent,false);
  for (const now of [106,110,115]) assert.equal(inspect(trace(), now).consistent, false);
});
test('a newer grant cannot reuse a prior data identity or scope', () => {
  const earlier = trace(100, custody, { ...release, dataSHA256: 'f'.repeat(64) });
  assert.equal(inspect(earlier).consistent, false);
  for (const key of ['origin','base','releaseSHA256','inventorySHA256','artifactSHA256','commit','attempt','runId','lockSHA256']) {
    const rows = trace();
    rows[7].release[key] += '1';
    assert.equal(inspect(rows).consistent, false);
  }
  for (const key of ['queued','inFlight','exclusive','blocked']) {
    const rows = trace();
    delete rows[1][key];
    assert.equal(inspect(rows).consistent, false);
  }
});
test('loss requires explicit cleanup and independently repeated tests', () => {
  const next = { ...custody, lease:'lease-2', session:'window-2' };
  for (const kind of ['owner-lost','drift','expired','race','remediation','interrupted']) {
    const prior = trace(100, custody, { ...release, releaseId:'old' });
    const stopped = [...prior, { ...custody, kind, at:116, blocked:false }];
    const cleanup = { ...custody, kind:'cleanup', at:117, confirmed:true, blocked:false,
      holdCleared:true, resultsDiscarded:true, sessionsClosed:true };
    const repeat = trace(120, next);
    assert.equal(inspect(stopped,128,next).consistent,false);
    assert.equal(inspect([...stopped,...repeat],128,next).consistent,false);
    assert.equal(inspect([...stopped,cleanup,...repeat],128,next).consistent,true);
    assert.equal(inspect([...stopped,cleanup,...repeat.slice(0,3),repeat.at(-1)],128,next).consistent,false);
    assert.equal(inspect([...stopped,cleanup,...trace(120)],128).consistent,false);
    assert.equal(inspect([...stopped,{...cleanup,resultsDiscarded:false},...repeat],128,next).consistent,false);
  }
});
test('the final witness must follow the most recent renewal and all checks', () => {
  const later = [...trace(), { ...custody, at: 108, kind: 'renew', until: 135, exclusive: true, blocked: false }];
  assert.equal(inspect(later, 109).consistent, false);
  assert.equal(inspect([...later, { ...trace().at(-1), at: 109, observedAt: 109 }], 109).consistent, true);
  const active = trace();
  active.splice(2, 1);
  active[0].until = 105;
  for (const r of active.slice(4)) { r.at++; r.observedAt++; }
  active.splice(4, 0, { ...custody, kind: 'renew', at: 105, until: 115, exclusive: true, blocked: false });
  assert.equal(inspect(active).consistent, false);
  assert.equal(inspect([...trace(), { ...custody, at: 108, kind: 'owner-lost', blocked: false }],109).consistent, false);
  assert.equal(inspect([...trace(), { ...custody, at: 108, kind: 'remediation', blocked: false }],109).consistent, false);
});
