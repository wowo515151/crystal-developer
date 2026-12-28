# MMFF94 balanced session metrology

`compare-mmff94-session-metrology.mjs` analyzes caller-supplied `MMFF94_WORKERS`
records. It is an offline reader. It does not start the browser, worker, solver,
provider, network, or hosted workflow.

The existing `compare-mmff94-warm-sessions.mjs` reader remains unchanged and
keeps its descriptive two-session behavior and `independentSessionsVerified:
false` limit. This new reader is a separate, stricter protocol; it requires at
least three distinct run IDs.

## Predeclared comparison

The protocol requires at least three records with distinct run IDs, the same
study, device, source commit, build digest, browser, cohort, ordered eight-job
input, baseline digest, worker settings, and energy tolerance. It also rejects
two records whose complete measurement payloads are identical after removing
the run ID. Relabeling a copied record therefore does not create another run.
Unique IDs and distinct measurements are intake checks; this reader does not
authenticate GitHub or independently prove that sessions were independent.

Each session must contain the exact nine-position repeated schedule:

| Repeat | Slot order |
| --- | --- |
| 1 | 1, 2, 4 |
| 2 | 4, 1, 2 |
| 3 | 2, 4, 1 |

Each position pairs the pool-start wave with the warm-compute wave by session,
repeat, position, slot count, and job index. Energy tolerance, exact XYZ parity,
worker count, the ordered-job identity, and the warm reply-vector alias must
pass before the paired timings are reported. The per-position outputs include
pool-start and warm batch elapsed time, their paired difference, eight
request-to-reply samples in each phase, per-job differences, and nearest-rank
p95 values. With eight samples, nearest-rank p95 is the largest sample. Across
sessions, the report summarizes the per-session paired differences by median
and range. It does not pool task samples as if they were independent sessions.

The reader emits one support row for every expected metric at each of the nine
positions, 28 memory phase rows per session, and one cancellation row per
session. Missing, duplicated, out-of-plan, invalid-parity, incomplete, and
observer-off evidence stays explicit. A memory gap does not erase a valid
timing pair. Duplicate raw position records are represented as one canonical
support row with their observed multiplicity and withhold that position.

## Limits of the retained measurements

The current harness measures pool-start batch time and per-task request-to-reply
time, then measures the warm wave. Pool-start includes worker startup, work,
scheduling, and replies; it does not isolate startup readiness. Per-task
request-to-reply includes queueing, computation, and response handling; the
retained rows do not split those intervals or record a transfer duration. JSON
byte counts from the separate single-CID probe are payload-size estimates and
are not repeated per-task transfer measurements. Main-document ResourceTiming
does not observe worker-internal fetches.

Cancellation records include termination, pending-skip, and accepted-reply
counts. They do not include a cancellation-start to settlement duration. The
reader reports that duration as not retained. It likewise does not infer a
whole-session total from individual worker waves. A complete paired timing
report therefore does not imply complete memory coverage or timing of these
unmeasured components.

The retained local receipt `.runtime/cd078-independent-browser-sessions-20261226-v1/receipt.json`
identifies two same-build balanced sessions, runs `51967543885` and
`51967913799`, with summary rows but without full raw worker reports. The
receipt SHA-256 is `08ef604e5640e6d749363f5120ce0c6c2eee7e1a3de5e6e2cf1e61875ec83bb8`;
the earlier session is on a different source commit. This retained set is
insufficient for this analyzer, so no real cross-session output is produced. The tests use
authored synthetic controls only; they are not additional hosted sessions and
do not produce a real-workload comparison. No speed recommendation,
hardware inference, throughput inference, worker promotion, scientific
qualification, or publication authority follows.
