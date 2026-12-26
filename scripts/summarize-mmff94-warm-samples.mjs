const slotOrders = Object.freeze([[1,2,4],[4,1,2],[2,4,1]]);
const schedule = Object.freeze(slotOrders.flatMap((order, repeat) =>
  order.map((slots, position) => Object.freeze({ repeat:repeat + 1, position:position + 1, slots }))));

function invalid(message) { throw Object.assign(new Error(message), { code:'INVALID_WARM_SAMPLES' }); }

export function median(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

export function nearestRankP95(values) {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.ceil(0.95 * sorted.length) - 1];
}

/** Summarize the existing balanced warm schedule without changing or dropping its raw rows. */
export function summarizeRepeatedWarmRounds(rounds, expectedJobs) {
  if (!Array.isArray(rounds) || !Number.isSafeInteger(expectedJobs) || expectedJobs < 1)
    invalid('Warm rounds and expected job count are required.');
  const located = [];
  let previousIndex = -1;
  for (const row of rounds) {
    if (!row || typeof row !== 'object' || Array.isArray(row)) invalid('Invalid warm round.');
    const index = schedule.findIndex(item => item.repeat === row.repeat && item.position === row.position);
    if (index < 0 || index <= previousIndex) invalid('Warm rounds are duplicated, reordered, or outside the balanced schedule.');
    const expected = schedule[index];
    const expectedOrder = slotOrders[expected.repeat - 1];
    if (row.slots !== expected.slots || !Array.isArray(row.order) ||
        row.order.length !== expectedOrder.length ||
        expectedOrder.some((slots, position) => !Object.hasOwn(row.order, position) || row.order[position] !== slots))
      invalid('Warm round does not match its balanced slot order.');
    if (row.elapsedMs !== undefined && row.elapsedMs !== null &&
        (typeof row.elapsedMs !== 'number' || !Number.isFinite(row.elapsedMs) || row.elapsedMs <= 0))
      invalid('Warm elapsed time must be finite and positive when present.');
    const parityFieldsPresent = Object.hasOwn(row, 'completed') && Object.hasOwn(row, 'sameXYZ') &&
      Object.hasOwn(row, 'withinTolerance');
    if (parityFieldsPresent && (typeof row.completed !== 'number' || typeof row.sameXYZ !== 'number' ||
        typeof row.withinTolerance !== 'boolean')) invalid('Warm parity fields have invalid types.');
    const parityStatus = !parityFieldsPresent ? 'missing' :
      row.completed === expectedJobs && row.sameXYZ === expectedJobs && row.withinTolerance ? 'passed' : 'failed';
    located.push({ index, row, parityStatus });
    previousIndex = index;
  }
  const groups = [1,2,4].map(slots => {
    const samples = located.filter(item => item.row.slots === slots);
    const timed = samples.map(item => item.row.elapsedMs).filter(value => typeof value === 'number');
    const missingSamples = 3 - samples.length;
    const parityStatus = samples.some(item => item.parityStatus === 'failed') ? 'failed' :
      missingSamples || samples.some(item => item.parityStatus === 'missing') ? 'missing' : 'passed';
    return Object.freeze({ slots, expectedCount:3, count:samples.length, timingCount:timed.length,
      missingSampleCount:missingSamples, missingTimingCount:samples.length - timed.length,
      medianMs:median(timed), p95NearestRankMs:nearestRankP95(timed), parityStatus,
      samples:Object.freeze(samples.map(({ row, parityStatus:sampleParity }) => Object.freeze({
        repeat:row.repeat, position:row.position, elapsedMs:row.elapsedMs ?? null, parityStatus:sampleParity
      }))) });
  });
  const status = located.length === schedule.length && groups.every(group => group.timingCount === group.expectedCount)
    ? 'complete' : 'incomplete';
  return Object.freeze({ schema:'mmff94-repeated-warm-summary@1', status, groups:Object.freeze(groups),
    browserSessionCount:1, p95Definition:'Nearest rank: sort ascending and take the 1-based rank ceil(0.95 × n).',
    medianDefinition:'Middle value for odd n, mean of the two middle values for even n.',
    throughputInference:false, hardwareInference:false,
    scope:'Descriptive elapsed time for the fixed batch in one browser session. No throughput or hardware capability inference.' });
}
