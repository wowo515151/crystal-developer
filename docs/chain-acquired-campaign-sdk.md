# Acquired Chain A campaign — native opt-in

The proposed R1 methods `studies.runAcquiredChainACampaign` and
`studies.inspectAcquiredChainACampaignProject` use the existing Chain A and
campaign controllers. They are unavailable in the global/default registry.
The host equivalents are `runAcquiredChainACampaign` and
`inspectAcquiredChainACampaignProject`.

The run request contains an ordered `capture`, `selectedCID`, and explicit
`cacheEnabled` boolean. The existing capture contract admits 1–16 unique CIDs
in version 2. Captures are caller-supplied, unverified data. No provider request
is made. The output retains the project, selection, method and evidence hashes,
and coverage for every requested CID. Unavailable, ineligible, duplicate and
cancelled outcomes remain visible. The existing project and transport limits
still apply, so a bounded capture does not guarantee that its result fits.

Inspection accepts only a portable project string and returns integrity-checked,
untrusted evidence. It does not issue a native study, resume handle, cache
owner, or permission to replay. A new run requires a separate explicit request.
Scientific qualification remains zero.

This source integration has passed source-only profile and canonical Git-blob
checks. Its hosted native SDK/agent qualification is not established by those
checks. Production generated SDK/guest parity, cross-call resume, live-provider
rights and full HS acceptance remain separate.
