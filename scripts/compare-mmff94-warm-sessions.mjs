import { summarizeRepeatedWarmRounds, summarizePoolStartPairs } from './summarize-mmff94-warm-samples.mjs';

function check(ok, message) {
  if (!ok) throw Object.assign(new Error(message), { code: 'INVALID_WARM_SESSIONS' });
}

function identifier(value) {
  return typeof value === 'string' && /^[a-zA-Z0-9][a-zA-Z0-9._:-]{0,127}$/.test(value);
}

function scopeOf({ studyId, deviceId, report }) {
  check(identifier(studyId) && identifier(deviceId), 'Declare the study and device scope.');
  const { sourceCommit, buildSHA256, browser, cohort, jobs, baselineReplySHA256, baselineReplyOrder,
    threadsReported, isolated, sharedArrayBuffer, processMemorySamplingEnabled, toleranceKcalMol } = report;
  check(typeof sourceCommit === 'string' && /^[a-f0-9]{40}$/.test(sourceCommit) &&
    [buildSHA256, baselineReplySHA256].every(value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)),
    'Expected exact source, build and ordered baseline digests.');
  check(typeof browser === 'string' && browser.length <= 160 && browser.trim() === browser && browser &&
    identifier(cohort) && Number.isSafeInteger(threadsReported) && threadsReported > 0 &&
    [isolated, sharedArrayBuffer, processMemorySamplingEnabled].every(value => typeof value === 'boolean'),
    'Incomplete browser or sampling conditions.');
  check(Array.isArray(jobs) && jobs.length === 8 && Array.isArray(baselineReplyOrder) &&
    baselineReplyOrder.length === jobs.length && toleranceKcalMol === 1e-4, 'Expected the eight-job study protocol.');
  for (let i = 0; i < jobs.length; i++) {
    check(typeof jobs[i] === 'string' && jobs[i].length <= 4000 && jobs[i].trim() &&
      baselineReplyOrder[i] === i, 'Missing job or noncanonical baseline order.');
  }
  return Object.freeze({ studyId, deviceId, sourceCommit, buildSHA256, browser, cohort,
    jobs: Object.freeze([...jobs]), baselineReplySHA256, threadsReported, isolated,
    sharedArrayBuffer, processMemorySamplingEnabled, toleranceKcalMol });
}

/** Offline comparison of supplied MMFF94_WORKERS records. Each run contributes one median per slot count. */
export function compareWarmSessions(sessions) {
  check(Array.isArray(sessions) && sessions.length >= 2 && sessions.length <= 32,
    'Supply two to 32 fresh sessions.');
  const runs = new Set();
  const observations = [];
  let scope;
  for (const session of sessions) {
    const report = session?.report;
    check(report && typeof report.runId === 'string' && /^[1-9][0-9]{0,19}$/.test(report.runId) &&
      !runs.has(report.runId), 'Each session needs a distinct hosted run ID.');
    runs.add(report.runId);
    const current = scopeOf(session);
    scope ??= current;
    check(JSON.stringify(current) === JSON.stringify(scope), 'Study, source, input, baseline or environment differs.');
    const rounds = report.repeatedWarmRounds;
    check(Array.isArray(rounds) && rounds.length <= 9, 'Expected at most nine balanced warm rows.');
    const summary = summarizeRepeatedWarmRounds(rounds, scope.jobs.length);
    const paired = summarizePoolStartPairs(rounds, scope.jobs.length, JSON.stringify(scope.jobs), scope.toleranceKcalMol);
    const issues = [];
    if (summary.status !== 'complete') issues.push('incomplete-timing');
    for (const group of summary.groups) {
      if (group.parityStatus !== 'passed') issues.push('parity-' + group.parityStatus + '-' + group.slots);
    }
    if (rounds.some(row => row.created !== row.slots || row.peak !== row.slots))
      issues.push('worker-count-mismatch');
    if (rounds.some(row => !Number.isFinite(row.maxDifference) || row.maxDifference < 0 ||
      row.maxDifference > scope.toleranceKcalMol)) issues.push('unverified-energy-parity');
    observations.push(Object.freeze({ runId: report.runId, issues: Object.freeze(issues), summary, paired }));
  }

  // Never pool partial sessions or count the three within-session repeats as independent sessions.
  const complete = observations.every(session => session.issues.length === 0);
  const groups = complete ? observations[0].summary.groups.map(({ slots }, index) => {
    const values = observations.map(session => session.summary.groups[index].medianMs).sort((a,b) => a-b);
    const middle = Math.floor(values.length / 2);
    const medianMs = values.length % 2 ? values[middle] :
      values[middle - 1] + (values[middle] - values[middle - 1]) / 2;
    return Object.freeze({ slots, sessionCount: values.length, medianMs,
      minimumMs: values[0], maximumMs: values.at(-1) });
  }) : [];
  return Object.freeze({ schema: 'mmff94-warm-session-comparison@1', status: complete ? 'complete' : 'withheld',
    scope, sessions: Object.freeze(observations), groups: Object.freeze(groups),
    statistic: 'Median and range of session medians for each reused slot count, in milliseconds.',
    independentSessionsVerified: false, throughputInference: false, hardwareInference: false,
    scientificQualification: false });
}
