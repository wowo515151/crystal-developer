# Native project research package adapter

`createProjectResearchPackage` seals the existing `ProjectStore.export()` text
as an inert evidence string, alongside latest source/input snapshots serialized
as exact JSON text. It does not canonicalize or rewrite native revision, run or
input hashes. ProjectStore retains artifact summaries, not event logs or
artifact bodies; those are marked unavailable. Exact pack/model identity hashes
are retained in dependency evidence, while missing payload bytes remain unknown
and dependencies are unavailable. Host runtime/inventory declarations are
recorded as declarations only; rights and scientific qualification are not
assessed. Package completeness remains incomplete.

`restoreProjectResearchPackageInert` validates package and entry integrity,
checks source/input text against the embedded native project, then calls
`ProjectStore.import` with the existing exact pack/schema/input precommit gate.
It returns `executed:false`, `replayPerformed:false`, and dependency blockers.
No source runs and no artifact/model bodies are reconstructed. Missing native
compatibility blocks import before storage commit; missing replay dependencies
do not prevent inert preservation when the native project itself is compatible.

The manual `project-import-precommit` hosted checker exercises native store
roundtrip, hash/key-order preservation, tamper rejection and explicit missing
content/dependency states. Its artifact contains metadata only. No browser
replay, runtime/model loading, rights clearance or scientific qualification is
claimed.
