# Inspect archived chain results against a changed study

Call the project package reader in `packages/projects/src/research-package-resume.ts` with
`await inspectResearchPackageResume(archiveText, recordedManifestSHA256, currentText)`.
The middle argument is the recorded canonical **manifest** digest from independent local custody.
A digest copied from the import cannot establish history. The report never grants reuse, even for matching bytes.

The opt-in profile uses existing research package v1 sealing and validation. See
`tests/research-package-resume.test.mjs` for a complete synthetic producer. Ordinary v1 records
keep their original validation behavior. A caller should display unsupported or rejected histories
for inspection only and discard any previous report after an error or edit.

* Supply the current JSON as exactly `{source, study}`. Use the complete original source payload
  and the archived inputs payload as the starting study. Set its schema to `chain-study-bindings@1`.
  Include a typed v2 definition and an inputs object keyed by every external binding exactly once.
  Bind runtime, environment and permissions to lowercase SHA-256 strings for independently recorded
  snapshots. Supply identities only, never credentials. The runtime hash must also match the package
  runtime. Unresolved package blockers invalidate all comparisons.
* Store event data as `{schema: "chain-completed@1", completed: [{nodeId, resultSHA256}, ...]}`.
  Include one artifact-data entry per node with the node ID as entry ID and payload
  `{nodeId, sourceSHA256, inputsSHA256, eventsSHA256, result}`. Use canonical JSON UTF-8 for
  the three entry payload digests and for each nonempty result object or array digest.
  The package validator recomputes every entry length and digest and checks the whole manifest.
* List completed nodes in observed completion order. In the archived definition each parent must
  appear before every node that consumes its result. A join waits for all parents. Independent
  branches may appear in any order, including either ordering of concurrent completions.
  For example, if B depends on A and C is independent, C A B and A C B are valid, but B A C
  fails even with recomputed hashes. The current edited definition cannot override this history.
  A separately retained original digest still rejects a different sealed archive.
* Source, parameters, topology, limits, runtime, environment or permission changes mark all rows
  stale. Input edits propagate through the archived graph. A changed binding set or a malformed
  archive rejects the comparison. Reports contain identities, byte counts and reasons only.
  Treat the independent status as a historical integrity observation. A separate live authorization
  and trusted operator would still need to establish runtime safety, rights and scientific validity.

This reader compares inert JSON in memory. It opens no project store, runs no operator, checks no
machine installation and grants no checkpoint, persistence or numerical reproduction authority.
