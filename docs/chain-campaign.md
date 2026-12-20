# Synthetic native Chain A campaigns

`runChainCampaign` runs a declared manifest through the existing native Chain A interface. The claim is limited to distances between synthetic finite points. The host must review the source declaration and the method inventory before running a manifest. There is no acquisition, dynamic operator loading or external solver in this interface.

The manifest pins each source representation, coordinates, labels, chain definition and parameters through canonical SHA-256 digests. The current method bundle covers the LF-normalized Chain A operator implementation and its helper dependencies, including the optional cache helper. Campaign execution uses the default uncached path. The campaign descriptor is bound separately by the reviewed source commit and hosted profile. The bundle is a component identity and does not authenticate the whole application.

The earlier `3581c2dd…` bundle remains available for integrity-checked historical inspection with its original identity. It cannot authorize current execution or restart. Unknown bundles are unavailable. A changed current bundle requires review and invalidates prior restart context.

Campaigns admit 1–16 entries and at most four Chain A nodes per entry. Execution is sequential with a configurable 0–1000 ms minimum interval between starts. Chain deadlines and scheduler limits still apply. This is cooperative local execution. It provides no hard CPU isolation.

Validation precedes deduplication. The first valid entry with the same coordinates, labels, dimensionality and full definition owns the work. Later matching entries retain their identity and a reference to the first entry. All entries remain in the coverage denominator, including validation failures, operator failures, cancellation and work skipped before starting.

`resumeChainCampaign` accepts only a locally issued handle and the identical manifest. It verifies prior evidence and retains terminal rows, including failures and duplicates. It runs only cancelled or skipped entries. A changed manifest or method pin rejects restart. Handles are process-local and cannot be recreated from serialized evidence. Project reopening verifies bindings and returns untrusted inspection data without granting restart authority. Durable trusted restart is outside this slice.

The optional progress observer receives the identity and status of each attempted entry after its result is retained. Observer errors do not discard evidence. Inert verification checks exact coverage and row shapes, duplicate ownership, chain order and status, artifact digests, receipts and input bindings. It does not recalculate or authenticate scientific results.

The representative campaign and project in `docs/verification/synthetic-chain-campaign*.json` are historical captures. The [earlier native cohort](https://github.com/wowo515151/crystal-developer/actions/runs/50543744790) covered the then-current source. The [current hosted DOM cohort](https://github.com/wowo515151/crystal-developer/actions/runs/50557490649) at `3bfa1baf46fca7ba26580e304b44cc7c4099a662` exercised the shared workbench and standalone views with the declared synthetic campaign. It checked coverage, selected source and export bindings, cooperative cancellation and process-local resume, historical untrusted inspection, and rejection of unknown or tampered evidence.

The views retain results in page memory and use text for portable projects. The hosted cohort establishes no durable trusted restart, worker termination, scientific qualification, pixel or accessibility assessment, deployment, or full H4 or HS11 acceptance.
