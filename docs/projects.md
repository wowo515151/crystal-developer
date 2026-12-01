# Local project persistence

The native ProjectStore keeps exact source, ordered input JSON and decimal strings, immutable pack versions/hashes, local price overrides, authored records, preferences, revision history and immutable run manifests. Generated schemas validate source/input/artifact summaries; source, input, revision and run hashes are checked before admission. A run must retain the source/input/packs of its captured project revision. Reusing a run ID with different content is refused.

Dexie 4.4.7 uses the dedicated `crystal-user-projects-v1` database and an atomic read/write transaction for expected-revision replacement. Hashing finishes before entering the transaction. Catalogue cache eviction never deletes this database. There is no cloud addon or automatic project deletion/migration repair. See the official [Dexie transaction documentation](https://dexie.org/docs/Dexie/Dexie.transaction%28%29).

Storage errors preserve existing durable records and retain new work in memory with an explicit unsaved warning and portable JSON export. Conflicting revisions are refused. Portable import uses a new project ID and preserves the complete original revision/run content; invalid or unsupported data is rejected. The profile allows at most 100 revisions, 100 runs, 16 selected packs and 8 MiB per project; reaching a bound requires export or another project, never silent history truncation.

The native and actual Chromium/Dexie fixtures are prepared for hosted verification. Workbench wiring, actual quota exhaustion, physical devices and full portable artifact export are not established by these fixtures. CD-044 remains pending.
