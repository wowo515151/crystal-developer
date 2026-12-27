import { compareWarmSessions } from './compare-mmff94-warm-sessions.mjs';
import { median } from './summarize-mmff94-warm-samples.mjs';

const slots = [1, 2, 4];
const orders = [[1, 2, 4], [4, 1, 2], [2, 4, 1]];
const own = (o, k) => Object.hasOwn(o, k);
const positive = n => Number.isSafeInteger(n) && n > 0;
const finite = n => Number.isFinite(n) && n >= 0;
const empty = o => o && typeof o === 'object' && !Array.isArray(o) && Object.keys(o).length === 0;

function check(ok, message) {
  if (!ok) throw Object.assign(new Error(message), { code: 'INVALID_WORKER_MEMORY' });
}

// The host currently retains phase extrema, not every frame. Audit only a
// separately retained frame list when present; never reconstruct one from HWM.
function verifyFrames(phase, problems) {
  if (!phase || !own(phase, 'processFrames')) return 'summary-only';
  const frames = phase.processFrames;
  check(Array.isArray(frames) && frames.length <= 2048, 'Unbounded phase frame sequence.');
  let maximum = 0, previous = -1, longestGap = 0, largestList = 0;
  const identities = new Set();
  let complete = frames.length === phase.sampleCount && frames.length >= 2;
  for (const sample of frames) {
    check(sample && finite(sample.atMs) && sample.atMs > previous && positive(sample.pidsListed) &&
      sample.pidsListed <= 64 && Array.isArray(sample.processes) && sample.processes.length <= sample.pidsListed,
      'Invalid frame chronology or process census.');
    if (previous >= 0) longestGap = Math.max(longestGap, sample.atMs - previous);
    previous = sample.atMs;
    largestList = Math.max(largestList, sample.pidsListed);
    const seen = new Set();
    let sum = 0;
    for (const item of sample.processes) {
      check(item && positive(item.pid) && !seen.has(item.pid) && typeof item.key === 'string' &&
        item.key.startsWith(item.pid + ':') && /^[1-9][0-9]{0,8}:[0-9]{1,32}$/.test(item.key) &&
        Number.isSafeInteger(item.rssKiB) && item.rssKiB >= 0 && Number.isSafeInteger(item.hwmKiB) &&
        item.hwmKiB >= item.rssKiB, 'Malformed or duplicate process sample.');
      seen.add(item.pid);
      identities.add(item.key);
      sum += item.rssKiB;
    }
    check(Number.isSafeInteger(sum) && sum === sample.rssSumKiB, 'Frame RSS does not reconcile.');
    if (seen.size !== sample.pidsListed || sample.vanishedBeforeRead !== 0 ||
        ![sample.inaccessible, sample.invalidRecords, sample.readErrors].every(a => Array.isArray(a) && !a.length))
      complete = false;
    maximum = Math.max(maximum, sum);
  }
  if (!complete) {
    problems.push('incomplete-process-frames');
    return 'incomplete';
  }
  check(maximum === phase.maxSampledAggregateRssKiB && largestList === phase.maxSampledProcessCount &&
    identities.size === phase.distinctObservedProcessLifetimes &&
    Math.round(longestGap * 100) / 100 === phase.maxSampleGapMs, 'Frame extrema disagree with the labelled phase.');
  return 'reconciled';
}

function observe(report, row, width, gapLimit) {
  const phase = row?.memory;
  const problems = [];
  const value = phase?.maxSampledAggregateRssKiB;
  const label = 'warm-compute-slots-' + width + '-wave-2';
  if (phase?.sampleErrors != null) check(Array.isArray(phase.sampleErrors) && phase.sampleErrors.length <= 2048 &&
    phase.sampleErrors.every(s => typeof s === 'string' && s.length <= 128), 'Invalid sample error list.');
  if (phase?.reason != null) check(typeof phase.reason === 'string' && phase.reason.length <= 128,
    'Invalid observer reason.');
  if (!row) problems.push('missing-round');
  if (!report.processMemorySamplingEnabled || phase?.skipped) problems.push('sampling-off');
  if (phase?.label !== label) problems.push('missing-or-wrong-phase');
  if (phase?.complete !== true || !Array.isArray(phase.sampleErrors) || phase.sampleErrors.length)
    problems.push('incomplete-boundary-or-sample');
  if (phase?.inaccessibleReads !== 0 || !empty(phase?.accessFailureCodes)) problems.push('permission-or-visibility-gap');
  if (phase?.vanishedBeforeRead !== 0 || phase?.invalidProcessRecords !== 0 || phase?.processReadErrors !== 0 ||
      !empty(phase?.invalidRecordCodes) || !empty(phase?.processReadErrorCodes)) problems.push('process-read-gap');
  if (!positive(phase?.sampleCount) || phase.sampleCount < 2 || !positive(phase.maxSampledProcessCount) ||
      phase.maxSampledProcessCount > 64 || !positive(phase.distinctObservedProcessLifetimes) ||
      phase.distinctObservedProcessLifetimes < phase.maxSampledProcessCount ||
      phase.distinctObservedProcessLifetimes > phase.sampleCount * 64) problems.push('insufficient-coverage');
  if (phase?.aggregateMethod !== 'sum of sampled VmRSS across the session PIDs; parallel reads are not atomic' ||
      phase.rssIncludesSharedPages !== true || phase.simultaneousPeakClaim !== false) problems.push('unbound-rss-scope');
  if (!positive(value)) problems.push('missing-or-invalid-rss');
  if (!finite(phase?.maxSampleGapMs)) problems.push('gap-unreported');
  else if (gapLimit !== null && phase.maxSampleGapMs > gapLimit) problems.push('declared-gap-limit-exceeded');
  return {
    repeat: row?.repeat ?? null, position: row?.position ?? null, slots: width,
    frames: verifyFrames(phase, problems),
    observedKiB: positive(value) ? value : null, eligibleKiB: problems.length ? null : value,
    maxGapMs: finite(phase?.maxSampleGapMs) ? phase.maxSampleGapMs : null,
    samples: positive(phase?.sampleCount) ? phase.sampleCount : null,
    reason: phase?.reason ?? null, errors: Array.isArray(phase?.sampleErrors) ? [...phase.sampleErrors] : [],
    problems
  };
}

function idleSnapshot(report, width) {
  // Repeated groups deliberately skip the held checkpoint. Use only the
  // matching earlier reused batch. A PSS reading is never a missing RSS peak.
  const matches = report.batches?.filter(r => r.slots === width && r.policy === 'reused') ?? [];
  const row = matches.length === 1 ? matches[0] : null;
  const sample = row?.held;
  const problems = [];
  if (!row || row.created !== 0 || row.peak !== width || row.completed !== 8 || row.sameXYZ !== 8 ||
      row.withinTolerance !== true || !finite(row.maxDifference) || row.maxDifference > report.toleranceKcalMol)
    problems.push('missing-or-unverified-initial-reused-batch');
  if (!positive(sample?.pssKiB) || !positive(sample?.sampled) || sample.sampled > 64 ||
      sample.exitedBeforeRead !== 0) problems.push('idle-pss-unavailable-or-incomplete');
  const checkpoint = sample?.hostMemory;
  if (report.processMemorySamplingEnabled && (checkpoint?.label !== 'pool-held' || checkpoint.complete === false ||
      checkpoint.vanishedBeforeRead !== 0 || !Array.isArray(checkpoint.inaccessible) || checkpoint.inaccessible.length ||
      checkpoint.pidsListed !== sample.sampled)) problems.push('idle-checkpoint-coverage-gap');
  return { slots: width, observedKiB: positive(sample?.pssKiB) ? sample.pssKiB : null,
    eligibleKiB: problems.length ? null : sample.pssKiB, problems };
}

function sessionIssues(report) {
  const { observer, summary, units } = report.memoryBudget ?? {};
  const issues = [];
  if (!report.processMemorySamplingEnabled) return ['observer-disabled'];
  if (units !== 'Linux procfs kB (KiB)' || observer?.requestedCadenceMs !== 20 ||
      observer.maximumSessionPidsPerSample !== 64 || observer.maximumMemoryPhases !== 28 ||
      observer.enabled === false) issues.push('observer-protocol-unverified');
  if (summary?.phases !== 28 || summary.incompletePhases !== 0 || !empty(summary.sampleFailures) ||
      !Array.isArray(summary.setupErrors) || summary.setupErrors.length) issues.push('session-coverage-incomplete');
  return issues;
}

function describe(values) {
  return { median: median(values), minimum: Math.min(...values), maximum: Math.max(...values) };
}

/** Read supplied MMFF94_WORKERS records. No acquisition, process access or execution. */
export function compareWorkerMemory(sessions, options = {}) {
  check(options && typeof options === 'object' && !Array.isArray(options) &&
    Object.keys(options).every(k => ['budget', 'maximumGapMs'].includes(k)), 'Unknown comparison option.');
  const { budget = null, maximumGapMs = null } = options;
  check(maximumGapMs === null || (finite(maximumGapMs) && maximumGapMs > 0), 'Invalid gap threshold.');
  if (budget !== null) check(typeof budget === 'object' && Object.keys(budget).length === 3 &&
    ['basis', 'reference', 'limitKiB'].every(k => own(budget, k)) &&
    budget.basis === 'sampled-session-rss' && positive(budget.limitKiB) &&
    typeof budget.reference === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(budget.reference),
    'Supply an independent named sampled-session RSS limit in KiB.');
  const comparison = compareWarmSessions(sessions);
  const ids = new Set(sessions.map(s => s.report.runId));
  const controls = sessions.filter(s => s.observerOff !== undefined);
  check(!controls.length || controls.length === sessions.length, 'Supply either all paired controls or none.');
  let off = null;
  if (controls.length) {
    for (const pair of controls) {
      check(pair.observerOff?.report?.processMemorySamplingEnabled === false &&
        !ids.has(pair.observerOff.report.runId), 'Control must be disabled, distinct and paired.');
      check(pair.observerOff.report.memoryBudget?.observer?.enabled !== true &&
        Array.isArray(pair.observerOff.report.repeatedWarmRounds) &&
        pair.observerOff.report.repeatedWarmRounds.every(row => row?.memory == null ||
          (row.memory.skipped === true && row.memory.complete !== true && row.memory.maxSampledAggregateRssKiB == null)),
        'Control contains observer-on evidence.');
      ids.add(pair.observerOff.report.runId);
    }
    off = compareWarmSessions(controls.map(s => s.observerOff));
    check(comparison.scope.processMemorySamplingEnabled &&
      JSON.stringify({ ...comparison.scope, processMemorySamplingEnabled: false }) === JSON.stringify(off.scope),
      'Observer pairs require matching workload, build and device.');
  }
  const rows = sessions.map(({ report, observerOff }, index) => {
    const rounds = report.repeatedWarmRounds;
    check(report.batches == null || (Array.isArray(report.batches) && report.batches.length <= 9),
      'Expected at most nine initial batches.');
    const issues = [...comparison.sessions[index].issues, ...sessionIssues(report)];
    const pressure = orders.flatMap((order, r) => order.map((width, p) => {
      const row = rounds.find(item => item.repeat === r + 1 && item.position === p + 1);
      const phase = observe(report, row, width, maximumGapMs);
      return { ...phase, repeat: r + 1, position: p + 1 };
    }));
    const idle = slots.map(width => idleSnapshot(report, width));
    const cells = slots.map(width => {
      const selected = pressure.filter(s => s.slots === width);
      const peaks = selected.map(s => s.eligibleKiB);
      const complete = !issues.length && peaks.every(n => n !== null);
      // Timing eligibility is independent of RSS coverage: an incomplete
      // observer sample must withhold memory, but it does not erase an otherwise
      // complete same-build timing/parity pair.
      const offSession = off?.sessions[index];
      const paired = !!offSession && offSession.runId === observerOff?.report.runId &&
        comparison.sessions[index].issues.length === 0 && offSession.issues.length === 0;
      const delta = paired ? comparison.sessions[index].summary.groups.find(g => g.slots === width).medianMs -
        offSession.summary.groups.find(g => g.slots === width).medianMs : null;
      return { slots: width, eligiblePhases: peaks.filter(n => n !== null).length,
        maximumObservedRssKiB: complete ? Math.max(...peaks) : null,
        observerOnMinusOffMs: delta };
    });
    return { runId: report.runId, controlRunId: observerOff?.report.runId ?? null, issues, pressure, idle, cells };
  });

  const groups = slots.map((width, index) => {
    const peaks = rows.map(s => s.cells[index].maximumObservedRssKiB);
    const snapshots = rows.map(s => s.idle[index].eligibleKiB);
    const differences = rows.map(s => s.cells[index].observerOnMinusOffMs);
    const eligible = peaks.every(value => value !== null) && comparison.status === 'complete';
    return { slots: width, suppliedSessions: rows.length,
      eligibleSessions: peaks.filter(n => n !== null).length,
      // Keep the independent limit distinct from the collector's JSON/payload bounds.
      sampledRssKiB: eligible ? describe(peaks) : null,
      observedAboveLimit: budget ? rows.flatMap(s => s.pressure.filter(p => p.slots === width &&
        p.observedKiB !== null && p.observedKiB > budget.limitKiB).map(p => ({ runId: s.runId, repeat: p.repeat,
          position: p.position, observedKiB: p.observedKiB, eligible: !s.issues.length && p.eligibleKiB !== null }))) : null,
      budgetAssessment: !budget ? 'undeclared' : !eligible ? 'withheld' :
        Math.max(...peaks) > budget.limitKiB ? 'observed-exceedance' : 'no-sampled-exceedance',
      initialIdlePssKiB: snapshots.every(n => n !== null) ? describe(snapshots) : null,
      pairedTimingDeltaMs: differences.every(n => n !== null) ? describe(differences) : null };
  });
  return { schema: 'mmff94-worker-memory-summary@1', scope: comparison.scope,
    status: groups.every(g => g.sampledRssKiB) ? 'complete' : 'withheld',
    groups, sessions: rows, budget: budget ? { ...budget } : null, maximumGapMs,
    simultaneousPeakClaim: false, observerOverheadVerified: false, slotRecommendation: null,
    budgetEnforced: false, physicalDeviceQualification: false, sessionsIndependentlyVerified: false };
}
