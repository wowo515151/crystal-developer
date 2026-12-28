# Retained molecular compatibility inspection

## Check the reviewed stored-input cohort

Run `node scripts/report-cafes-input-coverage.mjs` from the source root with
the retained catalogue, staged viewer files and original followup receipt
installed. This offline command prints counts and attribution. A nonzero
exit signals missing or contradictory evidence. The script reads fixed paths.
It accepts no network address, caller-specified review decision or rights
override.

The separate `reviewed-molecular-inputs@4` report is available through
`reviewMolecularInputs(receiptText)` in that script. It preserves the original
eight PubChem summaries under their existing pin. Both methods for each of
those eight records still fail at item-specific rights review. There is no
cross-provider match by formula or name.

The positive controls are the retained first-shard CAFES-QM9 sample of
Tenghui Li and Chong Sun, [Zenodo 23068308](https://zenodo.org/records/23068308),
CC BY 4.0. The local selection extracts one frame per molecule. The new
report compares those extractions with the transformed viewer JSON and
records hashes and counts. Preserve the [source notice](../electronic-pipeline/fixtures/cafes-qm9/NOTICE.md)
when sharing results. The source and staging manifests have fixed, separate
digests. For every frame the reader checks the declared source and licence,
the compressed and expanded bytes of both files, and the complete viewer
payload regenerated from the source. A formula match never chooses a frame.

For each frame the reader retains the tied indices at the occupied and empty
frontiers and picks the first original column of each group. It separately
checks the spin-summed unrelaxed CCSD density matrix. Each row identifies the
coordinate order, basis, AO order and phase signs by digest. SDK and serialized
agent selections must agree. The record-first and method-first views share
the same decision for each pair. Version 3 emits both PubChem selector
directions and a per-record/per-output CAFES matrix. Its class decisions are
independent: source charge can identify an ion; open-shell status stays
unassessed because the source spin convention and per-orbital spin labels are
unavailable; stereoisomer status stays unassessed without item stereo or
isomeric SMILES; fragment status stays unassessed without item bond graph and
fragment membership. Unsupported method pairs each carry their own missing
input reason. A verified stored input grants no permission to run a method.

In the retained 100-frame control, all 300 stored inputs matched across 59
formulas. The two C2H6O frames select occupied column 13 and empty column 14,
with different ordered geometries and coefficient hashes. The regression
checks those distinctions and rejects an edited receipt:

```sh
node --experimental-strip-types --test tests/cafes-input-coverage.test.mjs
```

The focused regression verifies both directions, the positive retained-input
controls, explicit missing-evidence classes, separate SDF and isomeric-SMILES
exclusions, and rejection of caller-granted rights. Version 4 also checks
source atom order, nuclear charge minus charge against electron count, the
complete RHF occupation vector, MO overlap orthonormality, and the CCSD
density trace against the same source overlap matrix. Both stored matrices
must use the pinned AO basis and dimensions. Synthetic classifier cases
exercise the ion and missing-charge branches; they are not cohort evidence.
These are consistency checks on retained inputs, not independent chemistry
validation or method qualification.

These checks cover the inputs to the viewer. Browser rendering, signed
orbital agreement after basis mapping, grid error and density normalization
require independent field evidence. Keep the original query cohort separate.

The shared headless and SDK entry point is
`packages/sdk/src/molecular-compatibility.mjs`. `planMolecularCompatibility`
accepts the exact retained receipt text, an ordered request list, and either
`record-first` or `method-first`. Both directions use one pair predicate and
return an ordered row for each request, per-method/per-record first failures,
stage counts, duplicate references, and the number of distinct records.

This path is read-only. It does not query PubChem, parse a molecular structure,
run a method, or authorize execution. The current retained receipt is pinned to
`.runtime/molecular-identity-structure-followup-20261226-v3/receipt.json` and
SHA-256 `8c32dd81e4c0e1167a03fe6f4ce6ebcf7192476ae732b3da013745fe8da64b4e`.
It has eight distinct source rows. Its provider bodies and property values were
not retained, and it records only an aggregate rights notice. Accordingly the
first failure for the retained rows is `SOURCE_RIGHTS_UNASSESSED`; a caller
cannot change that by supplying rights fields in a request. No row is marked
permitted, method eligible, attempted, completed, or scientifically admitted.

The planner also carries a version 1 first-party item trust registry in the
same pinned compatibility module. It currently has zero production entries.
A future permission entry must bind one exact CID, one exact SDF or property
record digest, one exact field, one exact method use, and a separately pinned
first-party review evidence path and digest. Request fields and provider-wide
notices cannot add an entry. The old receipt remains byte-for-byte unchanged.

`itemEvidence` reports permission first failures separately from independent
method-input gaps. The eight retained records form sixteen record/method
pairs: zero are permitted; all sixteen first fail
`SOURCE_RIGHTS_UNASSESSED`. The missing 2D dimension, absent raw SDF bodies,
and absent retained isomeric SMILES are listed independently. Charge,
open-shell state, stereoisomer status and fragment status remain `unknown` because
the receipt stores field-presence flags, not the property values or source
structure bodies. The metadata classifier has a synthetic positive control,
but its result is marked `metadata-only-control` and always has
`productionAdmission: false`.

The aggregate evidence is recorded in
[`pubchem-item-evidence-intake-20261228.json`](verification/pubchem-item-evidence-intake-20261228.json).
It contains the pinned receipt and source hashes, counts, and reason totals;
it omits identifiers and record values. The reporter reads the private pinned
receipt from its fixed project-root runtime path and emits only that aggregate.

The planner copies each ordered request ID and selector from own data properties
before awaiting receipt verification. Sparse arrays and accessor-backed request
fields are rejected without calling their getters, so later caller mutation
cannot change the rows being planned.

Use request objects with unique `requestId` plus `recordCid` for record-first,
or `methodId` for method-first. A repeated selector is retained as a duplicate
row referring to its first request. Cancellation preserves remaining request
positions. The SDK agent method is `molecular.compatibility.inspect`; the
headless entry is:

```text
node apps/headless/commands/molecular-compatibility.mjs inspect
```

It reads one JSON command from standard input with `protocolVersion: 1`, a
`requestId`, `method: "molecular.compatibility.inspect"`, and one argument
object containing `receiptText`, `direction`, and `requests`. The direct SDK
function validates the retained receipt digest before planning. Method IDs
describe input requirements; this inspection does not establish dependency
availability, provider rights, scientific validity, or solver execution.

The focused local regression is `node --test
tests/molecular-compatibility.test.mjs`. It compares both SDK directions,
tests duplicate and cancellation accounting, rejects altered receipt bytes,
checks request-field injection, and compares the serialized SDK agent with the
actual headless process.

## Inspect in the owned workbench

Open **Acquire and inspect → Molecular compatibility**. Paste the exact
retained receipt text or choose that local JSON file (512 KiB maximum). The
workbench does not embed the receipt or read a fixed project path. The shared
planner checks the exact UTF-8 text against the pin above before showing rows.
Use `Record first` with one CID per line, or `Method first` with one method ID
per line. Supported method IDs are `pair-distance-histogram@1` and
`openchemlib-mmff94`. Up to 16 ordered requests are retained, including
duplicates; later duplicate rows point to the first request.

The result gives ordered selectors, dispositions, the first blocking
prerequisite and each checked record/method pair. It reports requested,
duplicate, retrieval, distinct-source-record, eligible, attempted and
completed counts. A method-first row with no eligible pair closes as
`ineligible`; checking a method does not count as retrieving a molecule. The
current pinned summary contains eight distinct record rows and no retained raw
SDF bodies. Its rights notice is aggregate only, so its first failure is
`SOURCE_RIGHTS_UNASSESSED`. Obtain item-specific reuse terms and permission
before using source data. No provider, structure parser, solver or method is
called, and no execution is authorized. **Clear receipt and result** removes
the supplied input from the page.

The browser planner uses WebCrypto for the pinned SHA-256 check. The serialized
SDK/headless interface accepts no caller-provided `signal`; cancellation comes
only from the host-owned abort signal.

## Reproduce the existing discovery and holdout inventory report

Run `node scripts/report-molecular-compatibility-cohorts.mjs` from `.source`.
It reads the existing ordered retained-CID inventory and the exact locally
pinned eight-row summary, then compares the SDK and headless interfaces for
each existing cohort. It emits a count-only report with source pins and no CIDs,
record labels, query text or source values. Save stdout to
`docs/verification/molecular-cohort-compatibility-20261227.json` to retain the
reproducible evidence.

Each existing retained-CID group has three requests. All six are
`SOURCE_RECORD_UNAVAILABLE` in this particular pinned summary; none is
retrieved or eligible through either interface. This reports local summary
coverage and does not establish that a provider lacks those records. The
separate discovery and holdout query inventories contain sixteen textual
queries each. They remain unsearched and are not converted to CIDs. The
holdout selection group is an accounting control, not an independent
scientific holdout. No query class, molecule label or CID is copied into the
report.

The focused regression is `node --test
tests/molecular-cohort-compatibility-report.test.mjs`. It checks source pins,
cohort order, count-only output, first-failure counts, and SDK/headless parity.
