# Synthetic native Chain A campaigns

`runChainCampaign` runs a declared manifest through the existing native Chain A interface. The claim is limited to distances between synthetic finite points. The host must review the source declaration and the method inventory before running a manifest. There is no acquisition, dynamic operator loading or external solver in this interface.

The manifest pins each source representation, coordinates, labels, chain definition and parameters through canonical SHA-256 digests. The current `71871f6c…` method bundle covers the LF-normalized Chain A operator implementation and its helper dependencies, including the optional cache helper. Campaign execution defaults to the uncached path. A host may explicitly select process-local reuse for new runs. The campaign descriptor is bound separately by the reviewed source commit and hosted profile. The bundle is a component identity and does not authenticate the whole application.

The earlier `3581c2dd…` and `faf0b80a…` bundles remain available for integrity-checked historical inspection with their original identities. They cannot authorize current execution or restart. Unknown bundles are unavailable. A changed current bundle requires review and invalidates prior restart context.

Campaigns admit 1–16 entries and at most four Chain A nodes per entry. Execution is sequential with a configurable 0–1000 ms minimum interval between starts. Chain deadlines and scheduler limits still apply. This is cooperative local execution. It provides no hard CPU isolation.

Validation precedes deduplication. The first valid entry with the same coordinates, labels, dimensionality and full definition owns the work. Later matching entries retain their identity and a reference to the first entry. All entries remain in the coverage denominator, including validation failures, operator failures, cancellation and work skipped before starting.

`resumeChainCampaign` accepts only a locally issued handle and the identical manifest. It verifies prior evidence and retains terminal rows, including failures and duplicates. It runs only cancelled or skipped entries. A changed manifest or method pin rejects restart. Handles are process-local and cannot be recreated from serialized evidence. Project reopening verifies bindings and returns untrusted inspection data without granting restart authority. Durable trusted restart is outside this slice.

The optional progress observer receives the identity and status of each attempted entry after its result is retained. Observer errors do not discard evidence. Inert verification checks exact coverage and row shapes, duplicate ownership, chain order and status, artifact digests, receipts and input bindings. It does not recalculate or authenticate scientific results.

The representative campaign and project in `docs/verification/synthetic-chain-campaign*.json` are historical captures. The [earlier native cohort](https://github.com/wowo515151/crystal-developer/actions/runs/50543744790) covered the then-current source. The [hosted DOM cohort](https://github.com/wowo515151/crystal-developer/actions/runs/50557490649) at `3bfa1baf46fca7ba26580e304b44cc7c4099a662` exercised the shared workbench and standalone views with the declared synthetic campaign. It checked coverage, selected source and export bindings, cooperative cancellation and process-local resume, historical untrusted inspection, and rejection of unknown or tampered evidence. The later [typed graph native cohort](https://github.com/wowo515151/crystal-developer/actions/runs/50560764570) covered the changed Chain A component and historical bundle guards. It did not repeat the DOM cohort.

The views retain results in page memory and use text for portable projects. The hosted cohort establishes no durable trusted restart, worker termination, scientific qualification, pixel or accessibility assessment, deployment, or full H4 or HS11 acceptance.
## Acquired campaign project retention

The owned workbench can append an acquired campaign to the open project through
the existing revision-checked evidence store. The campaign project codec binds
the source capture, study, selection, method, coverage and outcomes. Portable
project import and inspection remain untrusted and cannot resume execution.
Only a process-local native handle can resume missing entries. The existing
project and research-package byte limits still apply.

The [bounded hosted retention cohort](https://github.com/wowo515151/crystal-developer/actions/runs/50585627274)
at `a96c923d67c93729443c6a41c338e0d0856752f4` exercised authored provider responses,
IndexedDB reload, portable project export/import, resealed tamper rejection and
inert inspection without a provider fetch. Its three requested records retained
the succeeded, ineligible and unavailable outcomes. This establishes no live
provider, durable restart or scientific qualification.

The [digest correction](https://github.com/wowo515151/crystal-developer/actions/runs/50585911086)
at `5aa130709160584065d46674c6b4a282d7e6f3ad` binds each retained event’s
`resultSHA256` to the full canonical result, or null when no result exists.
The earlier retention run remains evidence for its original revision.


## Opt-in process-local campaign cache

The campaign view can explicitly select reuse of completed native results for
new runs. Each view owns a bounded cache using the existing Chain A executor.
Source, node parameters, method and parent identity bind reuse. Changed inputs
or parameters invalidate their descendants while independent matches remain
eligible. Clearing prevents an already-running campaign from repopulating the
cache. Resume keeps the original local owner, even if selection changes.

Portable v1 and v2 evidence remains inert. Import cannot seed the cache or
authorize resume. Cache counters describe process-local orchestration and are
not scientific evidence. The [hosted native cohort](https://github.com/wowo515151/crystal-developer/actions/runs/50586294038)
at `6758f5fce20055042e841176f860efd0e4934fed` passed four cases covering
reuse, source and definition changes, eviction, clearing, between-entry
cancellation, owner isolation and authored acquired evidence. It did not test
browser controls, CPU preemption or live providers, and establishes no scientific
or full HS qualification.

The [hosted cache-control browser cohort](https://github.com/wowo515151/crystal-developer/actions/runs/50587318064)
at `c9ad90add93defed6cc209f93841b0f25472eed9` exercised the actual owned-workbench
mount and standalone entry in one document with declared synthetic points. It
checked default-off selection, repeated evidence and cache hits, clearing,
between-entry cancellation and original-owner resume after deselection. An
imported partial project could neither resume nor seed the independent mount.
This did not assess the standalone full page, accessibility, CPU preemption,
durable restart or live providers.
