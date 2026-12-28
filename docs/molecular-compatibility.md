# Retained molecular compatibility inspection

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

Use request objects with unique `requestId` plus `recordCid` for record-first,
or `methodId` for method-first. A repeated selector is retained as a duplicate
row referring to its first request. Cancellation preserves remaining request
positions. The SDK agent method is `molecular.compatibility.inspect`; the
headless entry is:

The planner copies each ordered request ID and selector from own data properties
before awaiting receipt verification. Sparse arrays and accessor-backed request
fields are rejected without calling their getters, so later caller mutation
cannot change the rows being planned.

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
