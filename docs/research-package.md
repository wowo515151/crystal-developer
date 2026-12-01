# Research package JSON

The first implementation is a data-only manifest and staged validator. It seals canonical JSON entry values with SHA-256 and UTF-8 byte counts, checks bounded JSON, paths, descriptor uniqueness, payload identity, and reference closure before returning an inert validated object. It exposes no restore, replay, source execution, UI, ZIP, or activation hook.

Entries describe source, inputs, events, artifact data, evidence, and included dependency records. Dependency availability is explicit: `included`, `reference-only`, or `unavailable`. Package completeness is derived from the declared coverage and dependency closure. A declared replay-compatible package also requires a runtime identity with a SHA-256 pin and recorded rights evidence; missing models, license records, or rights evidence prevent that state. This is a declaration over recorded identities, not proof of runtime availability, successful replay, legal permission, or scientific acceptance. “Rights evidence recorded” is an inventory fact.

Entry hashes and byte counts cover each entry's canonical JSON encoding. The manifest identity covers the canonical JSON object before its `integrity` member is added. Duplicate raw JSON keys and nonzero numeric underflow are rejected through the existing import JSON guard. This version does not restore data, substitute newer dependencies, or certify that recorded external references remain available.

Hosted checks use synthetic fixtures. Uploaded evidence is limited to run/source/dependency identities, hashes, counts, type codes, and outcomes. Package and fixture bodies remain inside the hosted process. Binary bundles, imported source execution, native replay, and user-facing export/import remain future work.
