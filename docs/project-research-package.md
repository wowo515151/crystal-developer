# Native project research package adapter

`createProjectResearchPackage` seals the existing `ProjectStore.export()` text
as an inert evidence string, alongside latest source/input snapshots serialized
as exact JSON text. It does not canonicalize or rewrite native revision, run or
input hashes. ProjectStore retains artifact summaries, not event logs or
artifact bodies. An optional trusted capture callback receives deeply frozen
runs from that exact exported snapshot. The live workbench can include authorized,
hash-verified artifact envelopes and retained event pages; absent historical
records remain explicitly unavailable. Exact pack/model identity hashes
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

Live capture has separate 512 KiB aggregate limits for events and artifacts,
within the existing 2 MiB package limit. Captured artifact envelopes preserve the
original summary, source, provenance, format, row type, value and observed storage
durability. The full native payload hash and value byte count are verified before
inclusion; they have different scopes from package-entry integrity. Memory-only
payloads can be included when accessible. Coverage records identify omissions,
and event-ring gaps and partial history remain explicit. Capturing retained data
does not grant redistribution rights or make runtime/model dependencies available.

The visible R1 package controls additionally wrap the unchanged validated JSON
package in a deterministic stored ZIP for multi-entry transport. ZIP import
reconstructs and stages that same canonical JSON through the existing inert
validator and native precommit restore. Exact original ZIP bytes are retained in
a separate same-origin browser store, keyed to the new project and checked
against its native archived package ID/digest before download. This sidecar is
user-provided inert data; it does not change native project state or package
completeness and disappears when browser storage is cleared. ZIP support does
not complete CD-074–076 or enable replay.
