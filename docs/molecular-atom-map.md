# Save and reopen a molecular atom-map proposal

Supply two ordered source endpoints and an externally enumerated mapping using `molecular-atom-map-selection@2`. The review compares explicit evidence only. It cannot determine whether somebody exhaustively enumerated symmetric alternatives or whether the asserted source rights allow a calculation.

## SDK and serialized agent

Import `prepareMolecularMapReview`, `reopenMolecularMapReview` and `dispatchMolecularMapAgent` from `packages/sdk/src/molecular-atom-map.mjs`. Call `prepareMolecularMapReview(selection)`. A withheld proposal has a reason and no artifact. For a reviewable proposal, store `reviewSHA256` separately in the host and keep the returned `artifact` for reopening. The zero-based map reads from reference index to candidate index. Each endpoint digest covers its exact labels, record identity, ordered coordinates and bond graph. The artifact omits source identifiers and coordinate values. Keep the map and digests private.

Reopen with `reopenMolecularMapReview(selection, artifact, heldPin)` using the current sources. Supply the same pin separately to the serialized agent as `dispatchMolecularMapAgent(text, heldPin, signal)`. The prepare command has this shape.

```js
const command = {
  protocolVersion: 1, requestId: 'review-1', method: 'molecular.atom-map.review',
  arguments: [{selection}]
};
```

For reopen, use `arguments: [{selection, artifact}]`. A pin provided by the message is rejected. Callers must keep the expected pin outside the portable file. An untrusted pin can establish only internal agreement.

## Native command

From the source root run `node apps/headless/commands/molecular-atom-map.mjs prepare` with the JSON command on standard input. Use `reopen` with the separately retained 64-character lowercase SHA-256 on the first input line, followed by the reopen command. LF and CRLF are accepted after the pin. Do not include paths or flags. The command reads one bounded UTF-8 message. Check the reply's `ok` field before reading `value`. A withheld result carries no replay authority.

## Project history

Use the native adapter in `apps/headless/src/molecular-atom-map-project.mjs`. Pass the open session, selection, artifact, `{projectId,revision,reviewSHA256}` and a current-selection callback to `saveMolecularMapReview`. Retain the returned record digest outside the project. An in-memory acknowledgement requires portable export before closing. A superseded selection can still have an acknowledged write.

Call `exportMolecularMapPackage(session, selection, {projectId,revision,reviewSHA256,recordSHA256}, isSelected, allowExport, signal)`. The host checks whole-project authority at preparation and immediately before release. Export reopens the sealed result against the external review and row pins before release. Hold the resulting package pin outside the sealed file. The rest of a project can contain private data. Retain the exact exported revision and package digest separately. Call `inspectMolecularMapPackage(text, selection, {projectId,revision,reviewSHA256,recordSHA256,packageSHA256})` with the sealed project and current ordered sources. Reopen checks the exact append in the retained revision history, the current row and the host pins. A missing base revision, later gap, duplicate, removal or replacement withholds the result. Unrelated edits can follow the saved review. Inspection leaves the archive inert. No review grants permission, scientific admission, execution or automatic selection.

## Recheck after closing

Call `readMolecularMapReview(session, selection, {projectId,revision,reviewSHA256,recordSHA256}, isSelected, signal)` on an open project. This reads its backing store again and checks the selected revision and its review history. Show a warning whenever `portableCopyRequired` is true. A memory-only project needs an exported copy before closing. The returned storage status describes this particular read. Aborting during a pending read detaches the caller immediately. The shared backend may still finish its transaction. A late answer cannot publish or overwrite the current selection. If an update falls back to memory after a backend failure, another store can still see the earlier persisted revision. Export the current session before closing it.

To inspect a saved export from a fresh process run `node apps/headless/commands/molecular-atom-map.mjs inspect-package`. Write three parts to standard input in order.

1. A single JSON line of the separately saved export pins (projectId, revision, reviewSHA256, recordSHA256, packageSHA256). Maximum 1,024 bytes before LF or CRLF.
2. The current ordered selection as one JSON line, up to 1 MiB before LF or CRLF.
3. The sealed native research package as UTF-8, up to 2 MiB.

Keep both custody and current sources outside the archive. The command verifies package integrity, history and proposal consistency. It prints the atom count and inert status flags. It accepts no path arguments. A damaged archive or a custody mismatch leaves standard output empty. A valid review still requires separate scientific assessment.

## Check native IndexedDB in a browser

From the source directory with Node 24, run `node scripts/serve-molecular-storage-check.mjs`. Open the printed loopback URL in a regular browser tab. Select **Save test review**, then **Reload and reopen**. After the new document loads, select **Reopen saved review**. The success message requires a committed IndexedDB transaction, a fresh store and session, a verified two-atom map, a rejected coordinate edit, and whole-project permission checks around in-memory sealing. A memory fallback withholds success.

The server reads a fixed first-party module list once, strips TypeScript with Node and serves those modules on a new loopback port for eight minutes. It blocks external connections with a content security policy. No login, profile changes, file picker, provider, solver or network dependency is required. The fixture uses a randomly named test database and keeps caller pins separately in tab storage. Both contain synthetic data only. Reloading the tab tests a new document on the same origin. It gives no assurance of profile retention after browser exit, quota eviction or disk loss.
