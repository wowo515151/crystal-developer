# Export a completed project chain for inspection

Use the existing project export and a separately retained run capture. Both arguments
are JSON strings, bounded together to 2 MiB of UTF-8 before validation. The sealed
archive has its own 2 MiB limit. The optional study profile adds no fields to the
ordinary project document and needs no changes to open legacy exports.

```js
const projectText = await store.export(projectId)
const retainedText = JSON.stringify(capturedRun)
const { archiveText, currentText, report, custody } =
  await sealProjectResumeInspection(projectText, retainedText)
```

The producer lives in `packages/projects/src/project-resume-export.ts`. It
compares immutable strings. Duplicate JSON keys, missing or unknown capture fields,
and mutable host objects fail before asynchronous validation. Portable project
validation covers source, input, revision, run, manifest, summary and scenario
identities. The archive omits emitted JavaScript and keeps its recorded digest.

## Required study evidence

- Select a successful run of the latest document. Finalizing a run advances
  the project counter separately. This bounded profile excludes pack and model dependencies.
- The captured input contains precisely `definition` and `inputs`. Each external
  input has a corresponding scenario identified by its name and path
  `["inputs", name]`. The manifest coverage record contains exactly
  `profile: "chain-study-bindings@1"` and `runtimeSHA256` (the captured digest).
  Missing or unrecorded identity cannot be reconstructed during export.
- Use retained run data in the existing headless capture shape. The required
  retained event value is the `chain-completed@1` record in the
  [inspection contract](research-package-resume.md). Every node needs one complete
  generic JSON artifact with the same identifier. The exporter recomputes the
  canonical UTF-8 byte count of its value and the complete retained payload hash.
  Provenance must bind the operator and version, ordered input or upstream IDs,
  and source references including snapshot hashes and license labels. Repeated
  references must agree across steps. Additional rights grants fail the closed
  capture shape. Source labels are unverified text.
- The evidence entry links the run, document and input hashes, input schema,
  compiler and runtime versions, operators, parameters via study definition,
  release, seed, budgets, exact input paths, output summaries and unresolved
  source terms. See the [read-only round trip](../tests/project-resume-export.test.mjs)
  for an example with synthetic records.

## Retain the independent digest

Keep `custody` in a separately controlled record when first sealing. Verify
`archiveSHA256` over the exact archive text and use the earlier
`custody.manifestSHA256` with `inspectResearchPackageResume` when reopening.
The returned study text gives the initial comparison. Supply the changed study
for subsequent comparisons. A fresh digest supplied alongside an import cannot
prove the identity or origin of an earlier record. Digests attest to matching
content only. This helper provides no storage, signing, license decision or runtime verification.

Completeness describes this inspection record alone. The v1 sealer requires
resolved replay dependencies for a compatible runtime declaration. Runtime evidence
therefore stays in the study and the package retains replay blockers for the
missing license inventory and unpinned execution runtime. All rows stay stale even
when integrity matches. Changed input reasons still identify affected branches.
Neither the side record nor the archive permits recovery, execution or sharing.
