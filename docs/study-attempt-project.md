# Study attempt history v2

`study-attempt-project.mjs` stores a checked summary of a prior typed study settlement through `WorkbenchProjectSession`. The caller supplies `expectedBinding`, `expectedNodeIds`, the full settlement record and its recorded digest as a separate prior receipt. `inspectBoundStudySettlement` validates that receipt before any project write.

The project stores the originating project and base revision, study and
attempt identity, settlement digest, cancellation flag and ordered node rows.
Each row holds a status, dispatch phase and optional artifact digest. The
writer omits node values, operator receipts, private database pins and bodies.
On reopen the reader reconstructs the settlement metadata and reruns
`inspectBoundStudySettlement`. Changing a row and rehashing only its outer
envelope fails this check. Repeated attempt identities withhold all copies.
Each copy that passes the integrity checks still reserves its attempt ID
within the study and its settlement digest. A fresh attempt can be saved
while the ambiguous rows stay hidden.
Even a valid record has status `integrity-checked-untrusted` and grants no
execution, import, storage or recovery authority.

## Save and release

Keep the external receipts in independent custody. Pass the host-owned
session, the admitted attempt receipt and the selected project revision to
the history service. Each attempt appends a new revision. A repeated
settlement, reused attempt ID or stale project selection refuses the write.
The 250 ms readback deadline bounds observation of an acknowledged save.
An unavailable readback gives no verification of storage.

```js
const saved = await saveStudyAttempt(session, receipt, projectId, revision, isSelected);
const sealed = await exportStudyAttemptPackage(
  session, projectId, saved.revision, isSelected, allowExport, signal
);
const reopened = await inspectStudyAttemptPackage(sealed.text);
```

**This exports the whole project.** Earlier revisions, authored records
and unrelated project inputs can disclose private details. Confirm the
recipient, applicable terms and consent in the native host before sharing.
Use a separate, minimal project for a receipt-only handoff. The host must
return synchronous true for both the `prepare` decision and the final
`release` decision, which includes the exact package digest. An active
editor selection alone gives no export permission. Check the returned
publication flag after a save. A stale selection or cancelled export
withholds the package. Reopen always reports permission as unassessed.

## Compare an interrupted attempt with an edited recovery

Keep a separate single-line JSON selection in the host. Supply the exact
`projectId` and `revision`, `packageSHA256` from the export, and
`beforeSHA256` and `afterSHA256` from the two original settlement digests.
They are distinct from the per-record envelope hashes. Use an independent
receipt store instead of copying the selection from an imported package.

From the source checkout in PowerShell, read a compact package with:

```powershell
Get-Content -LiteralPath selection.json,study.json | node apps/headless/commands/compare-study-attempts.mjs
```

The command accepts a selection line followed by the research package on
standard input. It uses the same project reader as the native
`compareStudyHistory(text, selection, signal)` function in
`apps/headless/src/compare-study-attempts.mjs`. It requires ordered attempts
from the same study, definition and node sequence. For each node,
`sameArtifactDigest` is true or false when both succeeded and null when
either value is unavailable. Check `bindingChanges` before comparing any
results. Equal digests identify the stored artifact values. They provide no
physical validation or authorization to replay.

The [recovery workflow](../tests/study-project-recovery.test.mjs) interrupts
a three-node inventory, edits its sampling input and reuses the independent
cell row. It compares all selected outputs to a clean run, verifies the
native and serialized status rows, saves both attempts and checks the reopened
archive offline. The [project controls](../tests/study-attempt-project.test.mjs)
exercise stale revisions, permission withdrawal, cancellation and an
unavailable readback.

Offline coverage uses the real in-memory project store, `WorkbenchProjectSession`, the existing research package writer/reader and a synthetic settlement receipt. It does not invoke a solver, retain scientific payloads, or qualify scientific results.
