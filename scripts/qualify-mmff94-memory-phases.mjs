const INITIAL_POLICIES = [
  { batchPolicy: 'fresh', phasePolicy: 'fresh-worker', wave: 1 },
  { batchPolicy: 'pool-start', phasePolicy: 'pool-start', wave: 1 },
  { batchPolicy: 'reused', phasePolicy: 'warm-compute', wave: 2 }
];

function phaseLabel(policy, slots, wave) {
  return `${policy}-slots-${slots}-wave-${wave}`;
}

function statusOf(outcome, enabled) {
  if (!enabled) return 'observer-off';
  if (!outcome) return 'missing';
  if (outcome.complete === true) return 'complete';
  return 'incomplete';
}

// Read the runner's retained phase rows against the declared schedule. Missing
// memory never removes a timing row, and observer-off remains explicit.
export function qualifyMMFF94MemoryPhases(report, sessionId) {
  if (!report || typeof report !== 'object' || typeof sessionId !== 'string' || !sessionId)
    throw new Error('MEMORY_PHASE_INPUT');
  const schedule = report.memorySchedule;
  if (typeof report.processMemorySamplingEnabled !== 'boolean' ||
      !schedule || !Array.isArray(schedule.initialSlotCounts) || !Array.isArray(schedule.repeatedOrders))
    throw new Error('MEMORY_PHASE_SCHEDULE');
  const enabled = report.processMemorySamplingEnabled === true;
  const canonicalOrders = [[1, 2, 4], [4, 1, 2], [2, 4, 1]];
  const scheduleValid = schedule.cancellationPhases === 1 &&
    JSON.stringify(schedule.initialSlotCounts) === JSON.stringify([1, 2, 4]) &&
    JSON.stringify(schedule.repeatedOrders) === JSON.stringify(canonicalOrders) && schedule.expectedPhases === 28;
  const expected = [{ kind: 'cancellation', repeat: 0, slots: 2, wave: 1,
    label: 'pool-start-slots-2-wave-1', outcome: report.cancellation?.memory }];

  for (const slots of schedule.initialSlotCounts) {
    for (const policy of INITIAL_POLICIES) {
      const batch = report.batches?.find(row => row.slots === slots && row.policy === policy.batchPolicy);
      expected.push({ kind: 'workload', repeat: 0, slots, wave: policy.wave,
        label: phaseLabel(policy.phasePolicy, slots, policy.wave),
        outcome: batch?.memory });
    }
  }
  for (const [repeatIndex, order] of schedule.repeatedOrders.entries()) {
    for (const [position, slots] of order.entries()) {
      const round = report.repeatedWarmRounds?.find(row => row.repeat === repeatIndex + 1 && row.position === position + 1);
      expected.push({ kind: 'workload', repeat: repeatIndex + 1, slots, wave: 1,
        label: phaseLabel('pool-start', slots, 1), outcome: round?.poolStartMemory });
      expected.push({ kind: 'workload', repeat: repeatIndex + 1, slots, wave: 2,
        label: phaseLabel('warm-compute', slots, 2), outcome: round?.memory });
    }
  }

  const rows = expected.map(item => {
    const actualLabel = item.outcome?.label;
    return { sessionId, kind: item.kind, repeat: item.repeat, slots: item.slots, wave: item.wave,
      label: item.label, status: statusOf(item.outcome, enabled),
      labelMatches: item.outcome == null ? null : actualLabel === item.label,
      outcome: item.outcome ?? null };
  });
  const keys = rows.map(row => [row.sessionId, row.kind, row.repeat, row.slots, row.wave, row.label].join('/'));
  const expectedLabels = expected.map(row => row.label);
  const labelsValid = rows.every(row => row.labelMatches !== false);
  const orderIssues = [];
  for (const [index, batch] of (report.batches || []).entries()) {
    const slots = schedule.initialSlotCounts[Math.floor(index / INITIAL_POLICIES.length)];
    const policy = INITIAL_POLICIES[index % INITIAL_POLICIES.length];
    if (batch.slots !== slots || batch.policy !== policy.batchPolicy)
      orderIssues.push({ index, expectedSlots: slots, expectedPolicy: policy.batchPolicy,
        actualSlots: batch.slots, actualPolicy: batch.policy });
  }
  const expectedBatchCount = schedule.initialSlotCounts.length * INITIAL_POLICIES.length;
  const expectedRepeatedCount = schedule.repeatedOrders.reduce((sum, order) => sum + order.length, 0);
  if ((report.batches || []).length !== expectedBatchCount)
    orderIssues.push({ code: 'INITIAL_ROW_COUNT', expected: expectedBatchCount, actual: (report.batches || []).length });
  if ((report.repeatedWarmRounds || []).length !== expectedRepeatedCount)
    orderIssues.push({ code: 'REPEATED_ROW_COUNT', expected: expectedRepeatedCount,
      actual: (report.repeatedWarmRounds || []).length });
  for (const [index, round] of (report.repeatedWarmRounds || []).entries()) {
    const expectedRepeat = Math.floor(index / 3) + 1;
    const expectedPosition = index % 3 + 1;
    const expectedSlots = schedule.repeatedOrders[expectedRepeat - 1]?.[expectedPosition - 1];
    if (round.repeat !== expectedRepeat || round.position !== expectedPosition || round.slots !== expectedSlots)
      orderIssues.push({ index, expectedRepeat, expectedPosition, expectedSlots,
        actualRepeat: round.repeat, actualPosition: round.position, actualSlots: round.slots });
  }
  if (expectedLabels.length !== schedule.expectedPhases) orderIssues.push({ code: 'SCHEDULE_COUNT' });
  const reportedPhaseCount = report.memoryBudget?.summary?.phases;
  const observerEnabled = report.memoryBudget?.observer?.enabled;
  const phaseCounterValid = observerEnabled === enabled &&
    (enabled ? reportedPhaseCount === schedule.expectedPhases : reportedPhaseCount === 0);
  const extraPhaseCount = enabled && Number.isSafeInteger(reportedPhaseCount)
    ? Math.max(0, reportedPhaseCount - schedule.expectedPhases) : 0;
  const counts = Object.fromEntries(['complete', 'incomplete', 'missing', 'observer-off'].map(status =>
    [status, rows.filter(row => row.status === status).length]));
  const identityUnique = new Set(keys).size === keys.length;
  const orderValid = orderIssues.length === 0;
  const idleProbeLabels = ['before-workers', 'after-termination'];
  const idleProbeRows = [report.beforeWorkers, report.afterTermination];
  const idleProbesValid = enabled
    ? idleProbeRows.every((row, index) => row?.hostMemory?.label === idleProbeLabels[index]) &&
      report.memoryBudget?.summary?.checkpoints === 8
    : idleProbeRows.every((row, index) => row?.label === idleProbeLabels[index] &&
      row?.skipped === true && row?.observerEnabled === false) &&
      report.memoryBudget?.summary?.checkpoints === 0;
  const accountingComplete = scheduleValid && rows.length === schedule.expectedPhases && identityUnique &&
    orderValid && labelsValid && phaseCounterValid && idleProbesValid && counts.missing === 0 &&
    counts['observer-off'] === (enabled ? 0 : schedule.expectedPhases);
  return { sessionId, enabled, expected: schedule.expectedPhases, accounted: rows.length,
    scheduleValid, identityUnique, orderValid, labelsValid, phaseCounterValid, extraPhaseCount,
    idleProbes: { status: enabled ? 'sampled-separately' : 'observer-off', valid: idleProbesValid,
      labels: idleProbeRows.map(row => row?.hostMemory?.label || row?.label || null) },
    accountingComplete, counts, rows, orderIssues };
}
