# Acquired Chain D and Chain F comparison

The opt-in R1 native SDK exposes `studies.runAcquiredChainD`,
`studies.inspectAcquiredChainDProject`, `studies.compareChainF` and
`studies.inspectChainFComparison`. The host-agent names omit `studies.`.
The global registry and R0 remain unavailable for these operations. Use
`getCapabilities` and `getApiReference` on the configured host to discover its
profile. The isolated qualification does not establish production compiler or
guest-runtime availability.

## Acquired D

Pass `{capture, siteIds, cutoffAngstrom, modeCount}` to the run method. The
capture is a bounded retained PubChem SDF record with the fields defined by
`AcquiredChainDRequest`. Supply the selected site IDs in the desired model
order. Preparation is explicit and occurs inside the host call. It does not
fetch data or require a Chain A run. The returned project retains the capture,
source/site mapping, definition, method and relative-network evidence. Source
URLs, CID, rights and identity checks remain caller-supplied claims. The
scientific qualification flag is false.

Inspect with `{project}`. Inspection checks retained bindings and returns
`integrity-checked-untrusted` evidence without issuing a native handle,
replaying the study or following URLs. Relative GNM quantities are
uncalibrated and do not establish physical dynamics.

## Chain F comparison

Pass a versioned request with two distinct host-bound fictional pellet case
IDs, per-case unknowns, explicit objectives and tolerances, and optional
weighted bounds, weights and clipping rules. The host owns the cases,
financial contexts and ranker. Missing or incompatible evidence remains
excluded and unrankable. No market or manufacturing recommendation follows.

The `chain-f-comparison-wire` version 1 response contains `trust`, the full
portable `project` text and a `summary` of counts, rows, ranking state,
frontier and weighted order. The project retains the complete evidence.
Inspection accepts `{project}`, checks it without reranking and returns the
same text and summary with `integrity-checked-untrusted` trust. The wire
projection avoids duplicating the complete per-case evidence. Existing
transport and project limits still apply.

The [bounded native SDK cohort](https://github.com/wowo515151/crystal-developer/actions/runs/50605937709)
at `82f0597` passed for authored D capture and two fictional F cases. It
checked 2 Å D mapping and relative values, F costs 35/40 CAD per accepted kg
and scores 0.65/0.60 under declared software assumptions, inert inspection,
invalid inputs, pre-abort and delayed-response suppression. The
[earlier run](https://github.com/wowo515151/crystal-developer/actions/runs/50605249644)
failed at F comparison with `RESOURCE_LIMIT`; the exact byte-versus-node
dimension was not recorded. The corrected wire projection retains the full
project without duplicating its contents.

The SDK realm used a globally fixed UUID test seam for parity. This does not
qualify production UUID uniqueness, a full workbench session, real quota
termination, CPU interruption, production compiled SDKs or physical science.
No live provider requests were made in the cohort.
