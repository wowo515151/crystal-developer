# Research package JSON and ZIP

The canonical `crystal-research-package` manifest remains data-only. It seals canonical JSON entry values with SHA-256 and UTF-8 byte counts, checks bounded JSON, paths, descriptor uniqueness, payload identity, and reference closure before returning an inert validated object. The R1 UI supports JSON and a bounded `.crystal.zip` transport around that same manifest.

ZIP export writes a deterministic, uncompressed archive with `manifest.json` plus one canonical JSON file per included package entry. ZIP import validates local and central directory records, CRCs, path safety, unique entries, exact payload sizes/hashes and the transport manifest, reconstructs the canonical package JSON, then uses the existing package validator and staged inert import path. No imported source or dependency body executes. Compression, encryption, ZIP64, comments and data descriptors are rejected.

The archive is limited to 4 MiB raw bytes, 4 MiB expanded bytes and 257 ZIP entries; JSON remains limited to 2 MiB. After a successful ZIP import, exact selected ZIP bytes are retained in a separate same-origin IndexedDB store keyed to the new project and bound to its native package ID and JSON digest. Before download, the UI verifies both the native JSON archive identity and original ZIP digest. If sidecar storage fails, import remains successful and inert, and the UI tells the user to keep the original file. Clearing browser storage removes this local archive.

Entries describe source, inputs, events, artifact data, evidence, and included dependency records. Dependency availability is explicit: `included`, `reference-only`, or `unavailable`. Package completeness is derived from the declared coverage and dependency closure. A declared replay-compatible package also requires a runtime identity with a SHA-256 pin and recorded rights evidence; missing models, license records, or rights evidence prevent that state. This is a declaration over recorded identities, not proof of runtime availability, successful replay, legal permission, or scientific acceptance. “Rights evidence recorded” is an inventory fact.

Entry hashes and byte counts cover each entry's canonical JSON encoding. The manifest identity covers the canonical JSON object before its `integrity` member is added. Duplicate raw JSON keys and nonzero numeric underflow are rejected through the existing import JSON guard. When adapting native project or input envelopes whose identity uses `JSON.stringify` property order, carry the original envelope as raw JSON text so package canonicalization does not silently change that hash. This version does not restore data, substitute newer dependencies, or certify that recorded external references remain available.

Hosted checks use synthetic fixtures. Uploaded evidence is limited to run/source/dependency identities, hashes, counts, type codes, and outcomes. Package and fixture bodies remain inside the hosted process. ZIP transport and visible UI acceptance are software-only; they do not establish complete scientific inspection, rights, exact-version replay, qualification, or CD-074–076 acceptance.
New packages containing the caller-declared `not-redistributable` reason carry
`formatCapability: "unavailable-reason:not-redistributable@1"`. The canonical
manifest digest includes this field. Readers reject unknown capability values
before import. Historical v1 packages, including earlier unmarked packages with
this reason, remain readable without rewriting their bytes. Their missing marker
cannot identify the producer's capabilities. Older strict readers reject the
new field. The staged-import version remains the transport protocol version.
