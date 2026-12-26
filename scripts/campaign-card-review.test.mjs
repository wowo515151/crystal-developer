import assert from 'node:assert/strict';
import test from 'node:test';
import { reviewCampaignCards } from './campaign-card-review.mjs';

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
    { ...stamp('renew', 2), until: start + 90 },
    ...['origin', 'api', 'model', 'import', 'witness'].map((kind, i) => ({
      ...stamp(kind, i + 3), observedAt: start + i + 3, queued: 0, inFlight: 0,
      passed: true, freshSession: true, release: { ...identity } }))
  ];
}

const tag = n => String(n).padStart(64, 'f');
function fixture() {
  const events = trace();
  events.push({ ...events.at(-1), at: 152, observedAt: 152 });
  const assignments = {};
  const sessions = ['PV','TE','ceramic'].map((domain, i) => {
    const entry = { task: tag(10+i), session: tag(20+i), tester: tag(30+i), variant: tag(40+i),
      assignedAt: 110+i, disclosedAt: 115+i, budgetMs: 31+i };
    assignments[domain] = { ...entry };
    const {budgetMs,...rest} = entry;
    const subject = ['photovoltaic absorber','thermoelectric material','structural ceramic'][i];
    return { ...rest, domain, role: 'tester', freshContext: true, startedAt: entry.disclosedAt,
      discoveryAt: entry.disclosedAt, deadline: entry.disclosedAt + budgetMs, finishedAt: 150-i-6,
      card: { objective: 'Study performance and manufacturability for this material class: ' +
        subject + '. Explain the evidence and any unresolved limitations.', url: release.origin + release.base,
        constraints: { budgetMs, cost:true, package:true, replay:true } } };
  });
  return { pins:{ release, custody, campaign: tag(1), assignments }, events,
    ledger:{ campaign:tag(1), preflight:107, start:109, end:150, sessions } };
}
const check = f => reviewCampaignCards(f.pins, f.events, f.ledger, 155, 60);
function rejects(edit) {
  const f = fixture();
  edit(f.ledger.sessions[0], f.ledger, f.events, f.pins);
  assert.deepEqual(check(f), {consistent:false,authorized:false});
}
test('three independently timed synthetic rows grant nothing', () => {
  const f = fixture();
  f.ledger.sessions.reverse();
  assert.deepEqual(check(f), {consistent:true,authorized:false,domains:3});
});
test('no spare fields, hints, swapped objectives or private variants', () => {
  rejects(r => r.card.objective += ' API');
  rejects(r => r.card.constraints.incumbent = 'withheld');
  rejects(r => r.card.variant = r.variant);
  rejects(r => r.card.url += '?hint');
  rejects(r => r.card.constraints.package = false);
  rejects(r => r.card.constraints.replay = false);
  rejects(r => r.card.constraints.cost = false);
  rejects(r => r.role = 'developer');
  rejects(r => r.freshContext = false);
  rejects((r,l) => l.sessions.pop());
  rejects((r,l) => r.domain = l.sessions[1].domain);
  for (const key of ['task','tester','session','variant']) {
    rejects(r => delete r[key]);
    rejects((r,l,e,p) => r[key] = p.assignments.PV[key] = l.sessions[1][key]);
  }
});
test('discovery is charged from disclosure with no clock reset', () => {
  for (const key of ['discoveryAt','startedAt','assignedAt','disclosedAt','deadline']) rejects(r => r[key]++);
  rejects(r => r.card.constraints.budgetMs++);
  rejects(r => r.finishedAt = r.deadline + 1);
  rejects((r,l) => l.start = l.preflight);
  rejects((r,l) => l.end = 138);
  rejects((r,l,e,p) => { r.card.constraints.budgetMs = p.assignments.PV.budgetMs = 75; r.deadline = 190; });
});
test('lost hold, preflight drift, prior release and replay are withheld', () => {
  rejects((r,l,e) => e.pop());
  rejects((r,l,e) => e[1].queued++);
  rejects((r,l,e) => e[1].inFlight++);
  rejects((r,l,e) => e.at(-1).release.dataSHA256 = 'a'.repeat(64));
  rejects((r,l,e) => e.at(-1).session = 'other');
  rejects((r,l,e) => e.splice(-1,0,{...custody,kind:'renew',at:120,until:201,blocked:false,exclusive:true}));
  rejects((r,l,e) => e.splice(-1,0,{...custody,kind:'owner-lost',at:130,blocked:false}));
  rejects((r,l,e) => e[2].until = 152);
  rejects((r,l,e) => e.at(-1).observedAt = 107);
  rejects((r,l,e,p) => p.assignments.PV.variant = tag(81));
  rejects((r,l) => l.campaign = tag(82));
});
