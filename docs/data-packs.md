# Immutable scientific packs

`PackManifest` separates real and synthetic snapshots, binds every source version and archive SHA256 to its rights/attribution, and lists bounded JSON shard hashes, decoded and observed compressed sizes, counts, coarse search filters, coverage and planning domains. Unresolved external phases and unsupported conditions belong in explicit coverage/limitations. A real pack still needs reviewed normalized records; this module does not manufacture those records or establish their scientific quality.

`PackLoader.manifest` requires a native reviewed pointer with exact manifest SHA256, ID/version and HTTPS directory. All resources remain in that same directory without redirects or credentials. Canonical JSON is required, including unique object keys. A loaded manifest has a native identity binding; a caller-created copy cannot authorize shard fetches. Each shard must match exact byte/hash/count metadata and pass the injected kind-specific schema/scientific validator before records are returned. Missing resources return coverage errors. Corrupt resources return data errors. Cancellation remains explicit.

The browser fetch adapter bounds decoded stream bytes before buffering. The loader snapshots pointers before awaits, verifies cached bytes on every use, discards corrupt cached bytes and fetches again, and treats cache failures/quota as optional-storage warnings. Cache keys include manifest and shard hashes, preventing version mixing. `IndexedDBPackCache` owns only `crystal-catalogue-cache-v1/resources`; it never opens saved-project or source/history stores. Cache eviction therefore only removes retrievable catalogue copies. Callers close owned cache handles at disposal.

The native tests use hand-authored synthetic values and injected cache/network services. They cover pointer/source/hash/path/count admission, corruption, missing resources, cache failures, cancellation and bounded streaming, preserving limit errors separately from missing coverage. A separate browser fixture checks actual IndexedDB close/reopen and cache-only clearing against retained user artifacts/source. Deployed resource loading, actual browser storage behavior and real-data admission require their separate evidence.

## Native data-pack loading qualification

The [bounded native cohort](https://github.com/wowo515151/crystal-developer/actions/runs/50698384882)
at `67e17688ae1bd20d4d7f14fee1896e35aacd5e52` passed the 23 original
pack-boundary cases without installing dependencies. It also opened the pinned
synthetic tutorial pack and an authored identity fixture through the native
catalogue validators. Together these cover compositions, phases, structures,
specimens, properties, recipes and indexes.

The additional checks exercised a resealed source-claim contradiction with
whole-shard rollback, missing and corrupt resources, budget and cancellation
outcomes, and preservation of an owned project through cache eviction and
reload. The transport and cache faults were injected. This cohort did not run
a browser, exhaust storage, validate production generated contracts or admit
real scientific data. The separate browser evidence retains its own scope.

## Browser cache lifecycle

The [bounded Chromium cohort](https://github.com/wowo515151/crystal-developer/actions/runs/50700073773)
at `613aaf31b35b7eddef2072b20dfbd4b64bbe7252` used actual IndexedDB
with a fixed synthetic in-memory transport. It verified cold storage, close and
reopen with a warm hit, distinct manifest-bound shard keys, corrupt-cache
refetch, cache-only clearing and refetch. The separately stored owned project
reopened with its exact export and both source revisions preserved.

The [initial attempt](https://github.com/wowo515151/crystal-developer/actions/runs/50699802268)
failed before browser startup because the initial sparse checkout omitted the
pinned runner. The corrected workflow includes it before checking its hash.
This cohort does not establish live HTTP, storage exhaustion, OS durability,
deployment, real-data admission or full SDK qualification.
