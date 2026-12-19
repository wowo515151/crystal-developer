# PubChem data picker

Run `node scripts/serve-pubchem-picker.mjs` from the project source directory. The server prints a loopback address. An optional second argument after the port is the absolute path of a private cohort receipt in the supported format. Keep that receipt outside the repository and review its rights before use.

Search by name, formula or CID, append candidates, or enter an ordered list of 1–16 unique positive CIDs. Retrieval uses the maintained paced PubChem client. Review every outcome, source URL, retrieval time, dimension, identity check, hash and rights notice. Provider backoff or failure can leave later entries unattempted. Cancellation and stale responses do not publish a new selection.

The read-only JSON contains a version 2 capture for explicit use with Chain A. Copy it to a compatible capture consumer when appropriate. No chain runs automatically. A source CID and a content hash do not establish chemical identity, quantum state or scientific accuracy. A 2D depiction does not supply physical 3D coordinates. Rights to redistribute individual records remain unestablished.

The optional retained receipt is read only at startup and exposed through a fixed loopback route. The server accepts fixed JSON routes and does not accept arbitrary URLs or filesystem paths from the page. The page uses plain text rendering and has no solver, file chooser or download control.

The research hub also links to the same picker. Run `node scripts/serve-research-hub.mjs 0 - ABSOLUTE_PRIVATE_RECEIPT_PATH` to inspect a retained data receipt without supplying an initial Chain A capture. An existing Chain A capture path may replace `-`. Staging validates the capture and keeps it in hub memory for the explicit Chain A view. Opening that view does not run the chain. A later stage replaces the previous staged capture.

The focused synthetic tests cover selection bounds, source failures, cancellation, stale publication and fixed-route origin checks. They do not establish browser rendering or scientific qualification.
