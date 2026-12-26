# Native and serialized evidence parity

The [method reference](native-evidence-discovery.md) describes twelve source methods. The [campaign handoff controls](../tests/discovery-attrition.test.mjs) cover the discovery reader separately. The [wire exercise](../tests/native-evidence-parity.test.mjs) called nine through first-party native and serialized entries using ten distinct argument shapes. It uses fixed imports and looks up the method spelling from the [reference JSON](native-evidence-contracts.json). A text request never chooses a module or callable.

## Observed comparison

Each exercised shape included malformed argument count, wrong method, extra envelope keys, invalid input and cancellation. Rejections preserved the absence of a value. Here **equal** means strict equality of the parsed successful value with the native report on the same synthetic request. These results concern request handling only.

| Source method or operation | Malformed native input and serialized outcome | Successful value control |
| --- | --- | --- |
| catalogue.periodic-orbital-coverage | Empty candidate set rejected | [Ordered projection rows](../tests/periodic-orbital-coverage.test.mjs) equal |
| catalogue.periodic-subspace-review | Incomplete pair rejected | [Subspace report](../tests/periodic-subspace-review.test.mjs) equal |
| catalogue.periodic-transport-review | Empty report set rejected | [Transport report](../tests/periodic-transport-review.test.mjs) equal |
| catalogue.periodic-reference-freeze · freeze | MANIFEST_MISMATCH in both | [Historical three-lock declarations](../tests/native-evidence-reference-parity.test.mjs) equal |
| catalogue.periodic-reference-freeze · preflight | MANIFEST_MISMATCH in both | [Historical 39 request declarations](../tests/native-evidence-reference-parity.test.mjs) equal |
| catalogue.dftb-parameter-preflight | Empty selections rejected | [Directed pair review](../tests/dftb-parameter-preflight.test.mjs) equal |
| catalogue.materials-cloud-products | Retention ceiling rejected | [Declared calculation rows](../tests/materials-cloud-product-inventory.test.mjs) equal |
| orbitals.levels.inspect | Missing atom selection rejected | [Molecular report](../tests/molecular-levels.test.mjs) equal |
| catalogue.absorber-study | Empty selections yield native INVALID_EVIDENCE, serialized VALIDATION_FAILED | [Thickness rows](../tests/absorber-study.test.mjs) equal |
| catalogue.thermoelectric-screen | Empty selections rejected | [Transport state points](../tests/thermoelectric-screen.test.mjs) equal |

The absorber dispatcher maps a private native evidence error to its declared public validation code. Other invalid payloads in this table returned VALIDATION_FAILED on both sides unless the table specifies another code. Pre-aborted calls produced CANCELLED. The original malformed reference controls use a placeholder. The additional positive controls below use the exact first-party study declaration.

## Reference acceptance under the registered protocol

The original positive run used the registered declaration and synthetic energy arrays. Its five checks are historical protocol observations. The [standalone controls](../tests/reference-declaration-controls.mjs) now construct three unrelated mock structures with 13 fresh requests each. An unregistered fourth identity remains outside all 39 study slots. Both SDK operations reject this unregistered text with MANIFEST_MISMATCH. The production digest stays fixed.

In the original registered run, the declaration branch kept 13 rows for each of three selected structures. All 39 distinct requests reached supplied-for-review. Thirteen additional comparator identities remained withheld, even when supplied with a copy of a synthetic observation. A cross-material swap left 13 reviewable. Reusing a study file for fitting left zero after resealing. One changed energy left 26. Replacing a method while retaining the prior digest left zero. Every transported report matched its native counterpart, with zero admissions and no scoring, alignment fit, source verification or independent validation.

The two host-created screens also received empty inventories on both paths. Two requested thicknesses kept NO_RECORD in order. The missing transport ID produced MISSING_RETAINED_RECORD. Neither row supplied evidence, scientific admission or a numerical result. Missing-inventory status belongs to a successful report, distinct from rejecting a malformed command.

## Held graph and scope

The retained electronic chooser and electronic eligibility adapters reach a file-backed catalogue host, planning code and the recipe pipeline through 40 and 42 source and data files respectively. They remain statically documented only here. The [discovery checks](../tests/native-evidence-discovery.test.mjs) read source literals without loading those adapters. No alternative host was used for either call.

## Run from the package root

Run `node --test tests/periodic-reference-freeze.test.mjs tests/native-evidence-reference-parity.test.mjs`. Four default controls cover the synthetic grid, digest mutation, cancellation and envelope handling, and native versus wire rejection. Twelve archive-dependent cases are explicitly skipped. Their absence provides no successful scientific comparison.

Set `CD067_REFERENCE_REPLAY=1` on that exact command only in a project with both original local files. Each consumer checks the applicable SHA-256 on the original bytes before parsing. Any other defined value, missing requested file, or changed digest fails. No archive is fetched. The [earlier controls](../tests/periodic-reference-freeze.test.mjs) use the registered declaration and historical receipt for inventory replay. The five later protocol controls need the declaration only. Synthetic flags never verify a source, confer rights or admit a model.
