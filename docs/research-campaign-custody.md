# Multi-package research campaign custody

Research packages keep their existing 2 MiB limit. A campaign custody record
holds up to 32 individually validated packages with a 16 MiB aggregate payload
budget. The outer value stores an ordered, digest-pinned index and separate
`{ordinal, text}` parts; it never joins the package texts into one package.
Each included part is inspected with the existing native research-package
validator and project artifact inspector.

The index binds its campaign ID, each ordinal, project ID, package ID, latest
project revision hash, ordered source run IDs, raw package SHA-256 and UTF-8
byte count. Duplicate project IDs, package IDs and payload digests fail.
Indices and package parts must be in their declared order. Missing, extra,
changed or reordered parts fail the complete inspection.

Each project part has one explicit availability:

- `included` carries a package body and verified project/run identity.
- `reference-only` carries a SHA-256 and byte count. Its project and run labels
  remain declared metadata because no package body is available to verify them.
- `unavailable` records a bounded reason and likewise carries no verified
  project body.

An external receipt has the same three states. An included receipt is hashed
from its exact UTF-8 text and pinned in the index. Reference-only and
unavailable receipts are not fetched. These pins preserve identity claims and
do not establish rights, provenance, execution or scientific validity.
Existing per-package rights and dependency disclosures remain unchanged.

`inspectResearchCampaignCustodyPart` verifies one included part against the
complete index and its index SHA-256. Call it for each included ordinal when a
transport or agent has a per-message size limit. A client must account for
every included ordinal exactly once before treating the whole index as
inspected. The serialized agent and stdin-only headless command expose this
single-part operation. The SDK also exposes full in-memory index and part
inspection.

`restoreResearchCampaignCustodyInert` first verifies the full index and every
included package, then uses the existing inert package import in a new memory
store. It preserves original project IDs, revision histories and source run
IDs. The result is marked `persisted: false`; the caller’s project store is not
mutated. A failed package discards the private staging store. Imported data
does not gain authority to execute, resume or qualify a study.

The API is available from `packages/sdk/src/research-campaign-custody.mjs`.
For line-oriented serialized review, send one indexed part at a time through
`packages/sdk/src/research-campaign-custody-agent.mjs` with method
`research.campaign.custody.inspect-part`. The headless command
`apps/headless/commands/research-campaign-custody.mjs` accepts that same JSON
request on stdin and writes a compact JSON receipt to stdout. It reads no file
paths and performs no URL requests.

Example single-part inspection request:

```json
{"protocolVersion":1,"requestId":"custody-part-0","method":"research.campaign.custody.inspect-part","arguments":[{"index":{},"indexSHA256":"<64 lowercase hex characters>","part":{"ordinal":0,"text":"<one ordinary package JSON text>"}}]}
```

The index above must be the exact index whose canonical UTF-8 digest is pinned
by `indexSHA256`; the abbreviated example is not a valid index.
