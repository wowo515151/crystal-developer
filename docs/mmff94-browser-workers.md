# MMFF94 worker reuse in the hosted workbench

## Check the page before choosing a runtime

Open **Bounded GPU matrix product**, expand **Browser support for workers
and graphics**, and click **Check browser features**. Repeat on the actual
Pages origin and the hosted test page separately. A successful loopback
screen applies to that origin and browser session alone.

The panel reports [cross-origin isolation](https://developer.mozilla.org/en-US/docs/Web/API/Window/crossOriginIsolated),
worker support and shared-buffer visibility. When the prerequisites are
present it attempts one [shared WebAssembly memory page](https://developer.mozilla.org/en-US/docs/WebAssembly/Reference/JavaScript_interface/Memory/Memory).
Use serial WebAssembly on a failed allocation. Independent message-passing
workers can still operate without shared memory. An allocated page alone
leaves module loading, worker startup and simultaneous work untested.

The [adapter request](https://developer.mozilla.org/en-US/docs/Web/API/GPU/requestAdapter)
reports a missing adapter, fallback classification, unclassified result,
failure or a three-second deadline. A late response cannot revise the report.
The check requests no device, submits no compute commands and records no
adapter identity in project evidence. Verify each workload's worker and
compare CPU results, transfers, memory and full elapsed time before enabling
acceleration. A non-fallback flag alone gives no speed or precision guarantee.

## Earlier observations

The [first comparison](https://github.com/wowo515151/crystal-developer/actions/runs/51577715061) at
`08affd57` ran eight requests per batch in Chrome on GitHub.
The lowest observed batch time was 51.4 ms with a single reused worker.
For these small inputs, initializing four workers consumed more time
than initializing one and finishing the whole batch.

| Worker slots | New worker per job (ms) | New pool (ms) | Same pool again (ms) |
|---:|---:|---:|---:|
| 1 | 4798.1 | 811.6 | 51.4 |
| 2 | 3864.4 | 1165.2 | 70.2 |
| 4 | 3360.5 | 2086.1 | 52.7 |

The fixed order was ethanol, methyl acetate, propane, acetone, propane,
acetone, ethanol and methyl acetate. Each job used one starting conformer,
MMFF94 and a limit of 1,000 minimizer iterations. Each lane sent one
request at a time to the emitted module worker and kept results in input
order. The fresh policy created eight workers per batch. The pool created
one per slot and kept those workers through the second batch.

All 72 replies reported convergence. Energies and the complete XYZ strings
matched the single-slot fresh run at every position. The comparison
tolerance was 0.0001 kcal/mol. An additional cancellation check terminated
two workers after dispatch, skipped six pending jobs and accepted no reply.

The clock starts before the first worker request or construction and ends
after all lanes finish. It includes message handling and omits final pool
teardown. The probe calls the emitted workers directly. It excludes PubChem
retrieval, project writes and display. Each setting has one observation,
in increasing slot order. Browser caches and host contention can affect
these times. The report records browser isolation and shared-memory
availability on the runner's loopback server. Public Pages and physical
device performance require separate checks.

The retained actual-Pages readiness report for run
[46566000136](https://github.com/wowo515151/crystal-developer/actions/runs/46566000136),
source `166f214196ebc497618131858527619ff7912aa5`, exercised the public
`https://wowo515151.github.io/crystal-developer/` origin. Its Chromium
standalone cold pass recorded `crossOriginIsolated: false`; the sampled
`index.html` response recorded null `cross-origin-opener-policy` and
`cross-origin-embedder-policy` headers. That older probe did not read
`SharedArrayBuffer`, so it provides no direct Pages observation of its
presence or absence. The retained worker benchmark below is hosted loopback
and separately observed no `SharedArrayBuffer`; it cannot fill that Pages
evidence gap. The readiness probe now records both `crossOriginIsolated` and
`typeof SharedArrayBuffer` for future exact-release Pages evidence. No Pages
release is implied by this instrumentation change.

## Idle memory and cancellation after use

The [second run](https://github.com/wowo515151/crystal-developer/actions/runs/51578034129) used the same
build and checked energies and coordinates for another 72 replies. Chrome
reported four logical processors, no cross-origin isolation and no
SharedArrayBuffer. Seven additional requests were cancelled immediately
after dispatch to warmed workers, across pools of one, two and four. The
harness discarded all seven and requested termination of every worker.

| Slots | Batch | Time (ms) | Chrome session PSS (MiB) |
|---:|---|---:|---:|
| 1 | pool-start | 780.9 | 479.8 |
| 1 | reused | 49 | 480.2 |
| 2 | pool-start | 1452.3 | 546.8 |
| 2 | reused | 61.4 | 546.1 |
| 4 | pool-start | 2197.1 | 659.8 |
| 4 | reused | 49.4 | 658.8 |

Linux proportional set size (PSS) divides the cost of shared resident
pages between processes. The runner sampled 15 Chrome session processes
at each barrier, outside the timed intervals. The session used 394.9 MiB
before testing and 611.0 MiB half a second after the final termination
requests. Each setting inherited the previous browser session. These
snapshots include the page and browser overhead, omit other sessions and
cannot identify a leak or the peak memory of an individual worker.

Use the manual **Hosted MMFF94 selection performance** workflow on the
reviewed main revision. Set `expected_sha` to its full commit and enable
`worker_matrix` for the fixture. The default mode measures the selected
PubChem study through the interface.

## Repeated warm batches

The [rotated run](https://github.com/wowo515151/crystal-developer/actions/runs/51591257638)
at `c9becbdd` retained the original nine settings and 72 observations.
It added three reused-worker batches at each slot count, all using the
same ordered eight-job fixture. The order rotated through 1, 2, 4; 4, 2,
1; and 2, 1, 4 slots. Each interval includes dispatch, message handling,
the eight replies and JavaScript scheduling.

| Reused slots | Median ms | Range ms |
|---:|---:|---:|
| 1 | 54.5 | 44.6–57.1 |
| 2 | 30.7 | 26.5–45.2 |
| 4 | 36.9 | 34.7–38.0 |

Each of the 72 added replies matched the original energy exactly and the
complete XYZ string at the same input position. The first nine batch
measurements remain separately reported. This one browser session shows
substantial warmup effects and some variation. It does not establish a
general setting or worker scaling law.

Chrome reported four logical processors, no cross-origin isolation and no
`SharedArrayBuffer`. Idle session PSS sampled 390.4 MiB before the fixture
and 669.6 MiB after final termination requests. Those barriers do not measure
peak allocation or confirm worker exit. The repeated warm runs omit extra
memory sampling because the added samples share the existing loopback browser
session and do not need a separate allocation estimate.

Two exact-commit attempts failed before publishing a result. Run
[51590664492](https://github.com/wowo515151/crystal-developer/actions/runs/51590664492)
stopped on a memory-snapshot timeout during the added rounds. Run
[51590986130](https://github.com/wowo515151/crystal-developer/actions/runs/51590986130)
exposed an out-of-scope count assertion. The implementation keeps snapshot
collection on the original batches and derives the repeat count from the
emitted report. The successful third run verified the nine original settings,
nine rotated warm rounds, output parity, worker cleanup and the
existing UI fixture.

The earlier rotation put two slots in the middle twice and four slots last
twice. The next hosted matrix uses 1, 2, 4 then 4, 1, 2 then 2, 4, 1.
Each slot count occupies each position once. This controls position within
a round. Browser warmup across rounds and carryover between adjacent pools
still require independent sessions. Keep the earlier measurements separate.

The hosted checker now keeps all nine `repeatedWarmRounds` rows and adds a
`warmTimingSummary` grouped by one, two and four slots. Each group reports
the expected count, observed timing count, median elapsed milliseconds,
nearest-rank p95 and parity state. The p95 rank is `ceil(0.95 × n)` in the
ascending sample order, using one-based ranks. A missing warm row or missing
timing remains visible as incomplete, while an explicit parity failure is
reported separately. The publication gate still requires all nine warm
rows and passing parity. The historical table above retains its recorded
median and range. Its underlying nine samples are not present here, so this
document does not add a p95 for that run.

The summary retains the original `repeatedWarmRounds` array in the emitted
result. It describes elapsed time for this fixed batch in one browser
session. It does not estimate throughput or hardware capability.

New paired reports retain each repeated round's pool-start elapsed interval,
ordered job identity, both reply-time distributions, and cold-to-warm energy
and exact XYZ parity. The shared offline reporter emits paired timings only
when all parity and identity evidence passes. Pool-start and warm memory remain
separate observations; missing memory is not treated as a failed pair. Older
reports without this optional pair are retained with pair status `unknown`.
The offline reader binds both timing intervals to the session's exact job order,
the declared energy tolerance, exact XYZ counts, and matching warm reply-time
vector; a self-declared looser tolerance cannot admit a pair.

## Comparing supplied worker sessions offline

Use `compareWarmSessions` from `scripts/compare-mmff94-warm-sessions.mjs`
with two to 32 previously captured `MMFF94_WORKERS` JSON objects. Supply
one object per distinct hosted run, with an explicit study and device
scope for each. For example, given two parsed records:

```js
const comparison = compareWarmSessions([
  { studyId, deviceId, report: firstRun },
  { studyId, deviceId, report: secondRun }
]);
```

Match source commit, build digest, browser version, reported threads,
isolation, shared-buffer visibility, memory sampling, cohort, ordered jobs
and ordered baseline reply digest. Verify the declared device profile and
fresh-session provenance separately. Run IDs alone cannot prove either.

The comparison recomputes each session from its raw nine rows. All jobs
must finish, match XYZ by position and pass the recorded 0.0001 kcal/mol
energy limit with the intended pool size. A missing time or failed check
withholds the entire comparison. Inspect each session's `issues` and
`summary` before collecting a replacement. Invalid schedules, repeated
run IDs and scope mismatches throw an input error.

For each slot count, the report gives the median and range of the session
medians. Each session has equal weight. Use these numbers for warm batch
dispatch through the last reply only. Cold setup, transfer outside the
batch, display, export, device qualification and runtime policy require
separate evidence.

## Reading supplied end-to-end phase records

Import `reportSessionPhases` from `scripts/report-mmff94-session-phases.mjs`.
It accepts the same array as `compareWarmSessions`. Each entry may also carry
a separate `phaseEvidence` object beside `report`. Keep the original eight-job
worker report unchanged. A historical warm-only entry produces an `absent`
phase record and retains its original summary under `warm`.

For a supplied batch, use this envelope. The names on the right refer to
values from the matching session and its separately recorded attempt.

```js
const phaseEvidence = {
  schema: 'mmff94-worker-phases@1', studyId, deviceId, runId: report.runId,
  buildSHA256: report.buildSHA256, baselineReplySHA256: report.baselineReplySHA256,
  timeUnit: 'ms', memoryUnit: 'bytes',
  samples: [{ sampleId, condition, slots, reusedPool, cacheHits, outcome, parity,
    totalMs, startMs, queueMs, transferMs, computeMs, renderMs, exportMs, peakBytes }]
};
```

Declare exactly one attempt for each cold or warm condition at one, two
and four slots per session. Use a globally unique sample identifier. Keep
incomplete sessions in the input. A cold batch creates a fresh pool
(`reusedPool: false`). A warm batch uses an existing pool (`true`).
Both require `cacheHits: 0` for result reuse. Keep cached-output studies
separate. The reader checks these declarations but cannot independently
verify pool history, scheduling order, input rights or device provenance.

Record `totalMs` from selection through completed export. Report worker
startup, queue residence, input and reply transfer, compute, render and
export as separate elapsed intervals. Do not add them to reconstruct the
total since they can overlap. Record `peakBytes` only for an observed
process-memory sample maximum with process sampling enabled. Use the same
observer and process scope throughout a study. An idle snapshot cannot
represent a peak. Omit unobserved metrics or use `null`. Zero is an
observation. All times use milliseconds. Byte counts are whole bytes.

For `completed` batches supply `parity` as `passed`, `failed` or `missing`
against the ordered reference. For `failed` and `cancelled` attempts, omit
`totalMs`, use `not-applicable` for parity and retain partial measurements.
Only a cancelled batch can supply `cancelMs`, from cancellation request
through terminal acknowledgement. The report counts cancellation and
failure separately and describes cancellation latency only for cancelled
attempts with full coverage.

Inspect `records` for the raw phase rows. Each `groups` entry names its
condition and slot count, outcome counts and reasons for withholding.
An unverified warm comparison withholds every phase group. A missing
attempt, failure, cancellation, parity gap or missing total withholds that
group's completed timings. Missing optional metrics withhold only their own
median and p95. A complete group describes its supplied total times.
The nearest-rank p95 equals the largest observation for fewer than 20
samples. Keep raw timings beside any summary. These data cannot establish
general throughput or a preferred device or slot count.

## Reading a worker memory phase

With process sampling enabled, the host samples the baseline before dispatch.
The 20 ms timer runs its reads only during a measured phase. If a periodic
read is still pending when the last reply arrives, the host finishes it and
starts one more read. This can add observer time after the work completes.
Each process has a separate read time. Parallel reads of the Chrome session
can miss short spikes and count shared pages more than once. Compare sampled
RSS with the per-process lifetime high-water marks separately.

If teardown finds a missing end marker, the phase reports
`MISSING_END_MARKER` and counts as incomplete even when memory reads succeeded.
Exclude it from complete comparisons. The deterministic host test uses a
delayed fake sample to check phase boundaries and interruption. Previous
measurements retain their original sampling conditions.

## Compare memory during work and at rest

Pass two to 32 supplied study records to `compareWorkerMemory` from
`scripts/compare-mmff94-memory-sessions.mjs`. It uses the same records
and workload checks as `compareWarmSessions`. Keep each original report.
The reader has no collector and does not dispatch any calculation.

```js
const memory = compareWorkerMemory([
  { studyId, deviceId, report: firstRun },
  { studyId, deviceId, report: secondRun }
], {
  budget: { basis: 'sampled-session-rss', reference: limitRecordId, limitKiB },
  maximumGapMs
});
```

Supply an independent limit in KiB with its study reference before looking
at results, or omit `budget`. The JSON payload limit and PID bound are not
memory limits. `maximumGapMs` is an optional cutoff for the observed
longest sample interval. A requested 20 ms timer does not guarantee 20 ms
coverage. Baseline and end samples can be the only reads in a short phase.

For the three repeated warm batches of each slot count, the reader takes
the largest sampled aggregate VmRSS in each session. It reports the median
and range of those session maxima for 1, 2 and 4 slots. A missing row,
inconsistent reply or worker count, incomplete sampling summary or loss of
phase coverage withholds the affected comparison. Session rows retain the
observed value, reasons, gap and sample count. A supplied above-limit
observation stays visible in `observedAboveLimit` even when eligibility is
withheld. A run below the line can still have missed a short spike.

For idle PSS use only the initial `reused` batch's `held.pssKiB` snapshot.
The balanced repeats intentionally lack idle readings. These separate sessions
of work differ in timing and accounting: do not subtract PSS from RSS, add
lifetime VmHWM values, or assign all session bytes to one worker. The census
can include the browser and its children. Reads are non-atomic and shared
resident pages can count repeatedly.

The hosted record normally retains the labelled phase summary only. If you
independently retained the exact samples, pair them at the original run,
repeat and position under `row.memory.processFrames`. Supply the chronological
list from that phase, limited to 2048 entries. Each entry has `atMs`,
`pidsListed`, `processes` (PID, `key` as PID:startTicks, `rssKiB` and `hwmKiB`),
`rssSumKiB`, `vanishedBeforeRead`, `invalidRecords`, `inaccessible` and
`readErrors`. Keep all empty error arrays. The reader checks identity,
census and sample sums and recomputes the largest sum and rounded gap.
Truncated or denied records cannot stand in for complete samples.
A phase marked `summary-only` has no independently reconciled frames.

To inspect timing perturbation, provide `observerOff: {studyId, deviceId,
report}` on every session using a distinct matched observer-disabled run.
The reader subtracts its warm median dispatch time from that of the paired
observer-on run for each slot count. Signed differences include ordinary
run variation. A timing pair requires valid timing and parity in both distinct
runs on the same source, build, browser, device, baseline and ordered jobs.
Incomplete RSS sampling still withholds the memory result but does not erase
that timing pair. Missing or failed controls leave the contrast unavailable.
The signed difference remains descriptive; it is not a causal overhead
estimate, recommendation or worker quota. No historical hosted records are
reclassified.
