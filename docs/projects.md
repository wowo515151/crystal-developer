# Local project persistence

## Owned workbench workflow

Use **Create project** or enter an existing ID and select **Open project**
in the [owned workbench](owned-workbench-serving.md). Reopening does not run
a study. Save fresh evidence explicitly, then use **Inspect saved evidence**
and **Export saved project to text** to inspect or retain it. Copy the JSON
securely if you need a backup. It can include source text.

The displayed storage status distinguishes IndexedDB from an unsaved
in-memory fallback. Export before closing an unsaved project. A conflicting
revision is refused, so reopen the current project before retrying an edit.
Portable inspection checks internal bindings and leaves imported evidence
untrusted. A new calculation requires an explicit supported preparation and
run; imported records do not confer execution authority.

The project profile retains up to 100 revisions, 100 runs and 16 packs within
8 MiB. It does not silently discard history. The historical implementation
notes below also describe the earlier Dexie and generated R1 paths.

The native ProjectStore keeps exact source, ordered input JSON and decimal strings, immutable pack versions/hashes, local price overrides, authored records, preferences, revision history and immutable run manifests. Generated schemas validate source/input/artifact summaries; source, input, revision and run hashes are checked before admission. A run must retain the source/input/packs of its captured project revision. Reusing a run ID with different content is refused.

`ProjectRun` now retains `emittedJavaScript: string | null` and a required native `RunManifest`. The store recomputes the actual retained JavaScript hash; it never executes that text. A failed compilation or earlier failure records both emission and emitted hash as explicit null. A succeeded run requires retained emission and non-null compiler/runtime versions. Component versions may be null only when that component did not execute; callers must obtain real versions from the release/compiler/runtime. The synthetic native fixtures explicitly identify their invented test versions and do not claim actual compiler execution.

The manifest has exactly these fields: `schema: 1`, `runId`, terminal `state`, `sourceHash`, `inputHash`, `emittedHash`, `releaseId`, `versions`, `seed`, `budget`, `packs`, `models`, `scenarios`, `coverage`, `diagnostics`, and `artifacts`. `versions` contains `sdk`, nullable `compiler`/`runtime`, and up to64 `{id, version}` algorithms. `seed` is uint32; `budget` uses the actual generated RunBudget contract. Packs use the same `{id, version, manifestSHA256}` records as the captured revision. Up to64 models have `{id, version, sha256}` immutable dependency references. `coverage` is a bounded JSON record for actual coverage observations or explicitly stated unknowns, not a store-issued coverage claim. Up to2000 diagnostics use the actual generated Diagnostic contract and any `sourceRevision` must match the captured source. Artifact bindings contain exactly `{id, hash, bytes, status}` and must cover every actual artifact once, without duplicates or contradictory status/size/hash.

Up to64 scenario bindings have `{id, inputPath, inputHash, normalizedHash}`. `inputPath` has at most16 string components, resolves from the exact captured `input.inputs` object (array indices use canonical decimal strings), and must resolve to a JSON object. An empty path binds the whole input object. `inputHash` is recomputed from that exact object's `JSON.stringify` serialization, preserving key order. `normalizedHash` is either null when no native normalization occurred or a distinct field containing native-engine normalized-result metadata; it is **not** substituted for the exact captured-input hash. Only the actual native engine can establish a normalized scientific result. The store validates references and checksum consistency, not scientific validity, engine authenticity, pack availability, or experimental evidence. Portable checksums detect internal contradictions/corruption and do not authenticate an imported author's claims.

Dexie 4.4.7 uses the dedicated `crystal-user-projects-v1` database and an atomic read/write transaction for expected-revision replacement. Hashing finishes before entering the transaction. Catalogue cache eviction never deletes this database. There is no cloud addon or automatic project deletion/migration repair. See the official [Dexie transaction documentation](https://dexie.org/docs/Dexie/Dexie.transaction%28%29).

Storage errors preserve existing durable records and retain new work in memory with an explicit unsaved warning and portable JSON export. Conflicting revisions are refused. Portable import uses a new project ID and preserves the complete original revision/run content; invalid or unsupported data is rejected. The profile allows at most 100 revisions, 100 runs, 16 selected packs and 8 MiB per project; reaching a bound requires export or another project, never silent history truncation.

Hosted run [46594630535](https://github.com/wowo515151/crystal-developer/actions/runs/46594630535) passed all 26 native project/adapter checks with zero strict diagnostics, plus actual Chromium/Dexie page reload and competing writes. Exact source, input key order, decimal/unknown values, pinned packs and immutable run metadata survived catalogue-only cache clear. The source-bound receipt is `docs/verification/project-storage-hardened-20261201.json`. Earlier 12-, 20- and 24-case preparation stages remain historical evidence. Full Workbench R1 integration, real storage exhaustion, physical devices and complete portable artifact export are separate gates; CD-044 remains pending.

The verified checks include manifest contradictions even after the portable outer hash is recomputed, missing required fields, actual emission hashing, exact scenario key order, diagnostic revision/artifact bindings, honest failed-compilation nulls and preparse character/UTF-8 limits. Source capture and later edits remain separate; queued finalization snapshots its manifest, and cancelled pre-submit captures release only their private pending identity. Emitted JavaScript and portable payloads remain browser project data; hosted evidence contains check names and hashes, with no executable bundle or emitted source.
