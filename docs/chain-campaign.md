# Synthetic native Chain A campaigns

`runChainCampaign` runs a declared manifest through the existing native Chain A interface. The claim is limited to distances between synthetic finite points. The host must review the source declaration and the method inventory before running a manifest. There is no acquisition, dynamic operator loading or external solver in this interface.

The manifest pins each source representation, coordinates, labels, chain definition and parameters through canonical SHA-256 digests. The method bundle pin covers the LF-normalized runtime sources listed in the method inventory test. That test recomputes the pin from the actual files. A changed method requires a reviewed new pin and invalidates prior restart context.

Campaigns admit 1–16 entries and at most four Chain A nodes per entry. Execution is sequential with a configurable 0–1000 ms minimum interval between starts. Chain deadlines and scheduler limits still apply. This is cooperative local execution. It provides no hard CPU isolation.

Validation precedes deduplication. The first valid entry with the same coordinates, labels, dimensionality and full definition owns the work. Later matching entries retain their identity and a reference to the first entry. All entries remain in the coverage denominator, including validation failures, operator failures, cancellation and work skipped before starting.

`resumeChainCampaign` accepts only a locally issued handle and the identical manifest. It verifies prior evidence and retains terminal rows, including failures and duplicates. It runs only cancelled or skipped entries. A changed manifest or method pin rejects restart. Handles are process-local and cannot be recreated from serialized evidence. Project reopening verifies bindings and returns untrusted inspection data without granting restart authority. Durable trusted restart is outside this slice.

The optional progress observer receives the identity and status of each attempted entry after its result is retained. Observer errors do not discard evidence. Inert verification checks exact coverage and row shapes, duplicate ownership, chain order and status, artifact digests, receipts and input bindings. It does not recalculate or authenticate scientific results.

The representative campaign and project are in `docs/verification/synthetic-chain-campaign*.json`. The capture script generates them from hand-authored data and verifies project readback. The focused native tests cover the 3–4–5 triangle, exact bin boundaries, RMS tolerance of 1e-12, duplicates, malformed source pins, operator failure, cancellation, restart and tampering. These results do not qualify scientific models, real acquisition, browser interfaces, SDK integration, full campaigns or release acceptance.
