# Native scientific project imports

This is a candidate native integration of the CD050 ledger. It does not activate a public method, change the SDK, or make imported science executable. The existing native foundation passed hosted run `46609626101` at `42c085c` (26 checks, zero strict diagnostics); the project adapter and integration fixture below await their own hosted evidence.

`R1Imports.open(environment, hooks, signal)` uses the actual verified `BrowserR1Environment`. Its native hooks are:

```ts
interface R1ImportProjectHooks {
  state(): ProjectState;
  readArtifact(id: string): Promise<{
    summary: ArtifactSummary; source: SourceSnapshot; value: JsonValue;
  }>;
  appendAuthoredRecords(expectedRevision: number, additions: readonly JsonRecord[]):
    Promise<{state: ProjectState; accepted: 'durable' | 'unsaved-memory'}>;
}
```

The project owner serializes the hook, checks the current revision even for empty additions, and merges only `authoredRecords`. Source, ordered input, user preferences, pack pins and immutable runs must survive unchanged. Nonempty additions increment the revision once. An explicit storage fallback is accepted only when the returned state says `durability: 'memory'`, `unsaved: true` and carries a warning; its exact records must remain in portable export. Native storage hooks are never fields in imported JSON.

On disposal the owner aborts the lifecycle signal and awaits `adapter.settled()` before closing project storage. This rejects queued new work while allowing an already accepted storage transaction to settle honestly; an abort cannot retroactively claim that a committed record was never saved.

The adapter exposes four operations:

* `registerHypothesis(registration, expectedProjectRevision)` reconstructs a full original hypothesis from the actual saved run, native-authorized route/evaluation view artifacts, captured scenario JSON and exact saved pack pins. The scenario's exact input hash and native normalized scenario hash remain distinct. Current source-linked profile requires an actual specimen, exact phase and processing history, and the allowed native producers. The route graph is independently forward validated. Full original property records come from that pinned catalogue, never a DTO summary supplied by an import.
* `importScientificRecord(text, expectedProjectRevision)` validates through the existing ledger/native scientific validators, then appends the exact text, UTF-8 hash/bytes, normalized immutable entry and receipt. Both new and duplicate requests call native CAS. Persistence succeeds before in-memory records, receipts, hypothesis bindings or retained-byte accounting are admitted.
* `listImportedEvidence({offset, limit})` returns bounded metadata, quarantine state and restore availability. It returns no original source bodies.
* `compareExperiment({id, version, offset, limit})` uses only a reconstructed native hypothesis and actual admitted observations. It preserves both original contexts/units/values, with unresolved processes/specimens/failed observations explicit. It never overwrites predictions or updates models/scenarios/planner inputs.

The native surface checks source character length before a bounded UTF-8 scan, with a 512 KiB text cap. The independent pure ledger retains its existing 2 MiB input profile. Pages contain at most 20 rows; comparisons allow at most 256 pairs, 256 KiB input data, a conservative 1 MiB replicated-copy estimate and a 256 KiB response. Invalid page/identity/revision requests fail before comparison work. Source URLs, attachment references and text resembling code remain inert data.

Authored records have an explicit native tag: `scientific-import-hypothesis` stores project ID, original registration and immutable hypothesis reference; `scientific-import-record` stores project ID, full source text/hash/bytes, complete normalized entry and receipt. The source's recipe envelope is a native **ProcessRecipe bundle**, not a mined source `RecipeRecord`; those formats remain distinct as documented in `imports.md`.

Restore reopens only exact saved catalogue versions/hashes. It rechecks source/receipt hashes and reconstructs hypotheses against current-project saved runs and native artifact authorization before replaying evidence with its original receipt timestamp. Unknown/missing pinned data and foreign-project portable records remain retained and visibly unavailable. No latest-pack substitution or imported authority flags are honored. Portable data can be exported while unavailable; copying a project does not issue old artifact handles or automatically reactivate hypotheses.

`scripts/check-imports-project.mjs` is hosted-only. Its twelve candidate groups include strict host/Worker graphs, four actual-native persistence regressions, and a real headless Workbench reference through TypeScript/QuickJS/Dexie. The fixture uses the production `WorkbenchProjectSession.appendAuthoredRecords` queue (parent hook `d52fd74`, exact no-op backend correction `157d955`). The browser path covers competing-writer CAS without phantom admission, a second writer winning inside an actual duplicate backend CAS, durable no-op acceptance and changed-same-revision refusal, exact original text/portable backup, failed-experiment comparison, fresh-page restore, explicit warned memory fallback, foreign-project inert restore, and source/input-edit/capture queues retaining intervening evidence. A live Workbench facade is also primed before an actual separate native writer appends evidence: its stale mutation must fail, the same facade must expose the externally committed record/new revision, and its refreshed retry must admit exactly once. Test-owned append wrappers do not reopen storage or reconstruct ProjectSession after conflict; production code must perform recovery. The injected storage rejection is not a claim of physical device quota exhaustion. Reports are metadata-only; scientific text, compiled source and portable bodies remain in browser/storage, with fixed checkpoints and safe codes on failure.
