# Native catalogue evidence

The fixed native host exposes `prepareNativeCatalogueQuery` in
`apps/headless/src/native-catalogue-query-issuance.mjs`. Only the original live
result from this explicit preparation can be saved through
`saveNativeCatalogueEvidence` in `native-catalogue-query-project.ts`.
The selected project must pin the same catalogue. The existing session appends
one record with its expected revision and retains prior authored records.
The receipt distinguishes durable storage from unsaved memory and identifies
the committed target even if selection subsequently changes.

The record retains the exact request, result, coverage, unknowns, catalogue
manifest and resource identities, operator and host versions, and the hash
of the fixed host source file. That hash identifies the file, not a compiler
or complete runtime build. Compiler identity is null. Catalogue bodies and
runtime are not embedded. The operator closure is unavailable in the record,
in version 1 records. Version 2 binds the reachable first-party source files in a
separate source-closure manifest and records Node and engine versions. The
runtime binary identity remains unavailable, so exact replay readiness is
unproven. The fixed host uses the synthetic tutorial pack.

The existing research-package service exports the selected project.
Inspection and inert restore check integrity without issuing a live result,
loading a catalogue or executing a query. Hashes and native labels do not grant
save authority. A new preparation is explicit and uses only the fixed host;
its new record may link to the preserved historical record. Missing pack or
runtime dependencies remain unavailable. No production guest, physical
qualification or real-data admission follows.

The [hosted qualification](https://github.com/wowo515151/crystal-developer/actions/runs/50699293575)
passed at `268640fe1c9d51e79a51c0d1a9f751bf25f4a1b7`. Four ordered checks
covered live issuance, tamper and lineage, inert portable restore with explicit
fresh preparation, and missing-project-pack or selection denial. The official
aggregate and step logs contain identical complete report payloads.

The [source-closure qualification](https://github.com/wowo515151/crystal-developer/actions/runs/50699885050)
passed at `41242f1e32bbe29cf6ddaca430bf48c526f87ffb`. Its four ordered
checks include the version 2 source-closure and runtime identity assertions.
Version 1 records remain readable with their original unavailable closure.
The runtime binary is still unidentified and no exact replay is claimed.
