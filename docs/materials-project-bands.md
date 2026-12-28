# Inspect a Materials Project band slice

Use this opt-in [SDK reader](../packages/sdk/src/materials-project-bands.mjs)
for a small, authorized, plain JSON export. It has no provider credentials
or network access. It accepts the normalized format below. Raw archives,
Python objects and provider-specific object reconstruction are outside its scope.

The [Materials Project AWS guide](https://docs.materialsproject.org/downloading-data/aws-opendata)
lists separate parsed band-structure and DOS collections. The
[AWS registry](https://registry.opendata.aws/materials-project/) links to the
provider's terms. Check rights and attribution for the specific task and
use before exporting. Keep a source record and independent receipt for the
exact export. A hash alone cannot verify rights or authenticate a calculation.

## Pick one calculation

Use a single material, task, structure and method per export. Keep the
original spin and k-point order, including repeated path endpoints. Identify
the correct task from the property's provenance. The material ID alone
cannot select a calculation. Keep line and uniform sampling separate as
described in the [electronic-structure methodology](https://docs.materialsproject.org/methodology/materials-methodology/electronic-structure).
Keep mp-149 separate from the registered 39 JARVIS reference points.

Copy both identifiers exactly, including any leading padding. The
[Materials Project identifier guide](https://docs.materialsproject.org/data-production/identifiers)
explains why the calculation with the same numeric label as silicon
can be unrelated to its current properties. Both fields accept legacy
`mp-` plus a positive integer of up to 12 digits. For alphabetic IDs the
material still takes `mp-` and the [task ID](https://materialsproject.github.io/emmet/_reference/emmet.core.types.typing.format_task_id.html)
uses bare letters. The reader accepts one to eight lowercase letters
representing a nonzero ID. It checks syntax only. Replacing a pinned
spelling with an equivalent shorter one requires a new receipt.
Keep the original receipt for comparison. Changing only its task label fails
against the original export. Editing the export too and recomputing its hash
can pass both checks even when the source note says nothing about the task.
Verify the exact task and source version against the provider record before
pinning them. A changed timestamp in that note changes its bytes. Offline
custody detects the change against the old digest, while the projection
order check never reads the note.

```js
const result = await inspectMaterialsProjectBands({
  expected: { materialId, taskId, structureSHA256, exportSHA256,
    methodSHA256, sourceSHA256, rightsSHA256 },
  sourceText,
  selection: { spin: 'nonpolarized', bandIndex: 0, kIndex: 1, siteId, orbital }
}, signal);
```

Supply any of the three optional method, source and rights digests from
independently retained records. Each supplied digest must match the slice
even after a new export digest is calculated. A mismatch returns
`STALE_SELECTION`. Omit unavailable pins. A match checks consistency only,
so `sourceVerified` and `rightsVerified` remain false.

The serialized entry is `dispatchMaterialsProjectBandsAgent(text, signal)`.
Send `protocolVersion` 1, a `requestId`, method
`catalogue.materials-project-bands` and the same request as the sole item
in `arguments`. The [test](../tests/materials-project-bands.test.mjs)
constructs an example with deliberately artificial values.

## Inspect a slice in a separate local tab

From the source root, create a fresh static build and copy the manifest digest
printed by the builder. Supply that digest to the reader host.

```sh
node scripts/build-owned-workbench.mjs ./local-band-build
node scripts/serve-band-slice.mjs ./local-band-build <manifest-sha256>
```

Replace `<manifest-sha256>` with the printed 64 hexadecimal characters.
Open the loopback URL printed by the second command. Stop it with Ctrl+C.
The [reader host](../scripts/serve-band-slice.mjs) serves the same slice
controls and the inspection modules on an ephemeral loopback port. The
result stays in the page. You can read the value and its provenance
without opening a project, enabling a provider or loading a solver.
Choose files on a machine and browser profile authorized to read them.

## Inspect a slice in the workbench

Open **Acquire and inspect → Band slice** in the owned workbench. Select
the original JSON slice and the same selection file used for the headless
command below, then choose **Inspect slice**. The panel reads both files
locally. Use the spin, band, point, site and orbital controls to change the
selection. The point menu preserves repeated coordinates at their original
path occurrences. Expand **Calculation and original array positions** for
the task, source digests, index mapping and any matching independent entries.

An independent point or pair of projection checks in the selection file
continues to constrain every edit. A conflicting selection clears the value.
Select the original entry again or load another independently prepared receipt.
To compare two phases, choose **Keep this inspected phase in page memory**
before selecting the second slice and receipt. Choose **Inspect slice**, then
**Compare energies and projection order**. If the current phase is
unavailable, correct its receipt against the original record and inspect
again. The panel keeps the first phase through that retry. Check the original
point indices even when the coordinates and energies agree. Both readings
show the supplied eV value, energy reference and projection-order diagnostic.
The panel compares energies only when both point receipts match and the
calculation, original occurrence, sampling, coordinates and energy reference
agree. A repeated endpoint can have identical coordinates and a different
original position. The panel explains the difference and withholds agreement.
For a matched occurrence with projections in both slices, the panel also
reports how many shared entries agree. It requires distinguishable axis order
and identical explicit projector definitions. It counts discrepancies in site
labels, orbital labels and raw weights separately from the energy decision.
For example, the energies can match while one of four shared cells differs.
A missing control, ambiguous order or different projector leaves the energy
decision visible. The panel excludes the underlying projection tables from
this report.
**Remove kept first phase** leaves the current
reading available. **Clear files and result** discards both phases.
The retained crystal chooser keeps its own selection throughout.

## Inspect a local export

From the repository root, run the [headless command](../apps/headless/commands/materials-project-bands.mjs)
with Node 24. The following examples use shell input redirection, available
in Command Prompt and Bash.

The [synthetic slice](../examples/materials-project-bands-synthetic-slice.json)
and [matching receipt](../examples/materials-project-bands-synthetic-receipt.json)
are fully fabricated and make no provider or rights claim. From `.source`, run:

```sh
node apps/headless/commands/materials-project-bands.mjs inspect examples/materials-project-bands-synthetic-receipt.json < examples/materials-project-bands-synthetic-slice.json
```

The selected local band 1 and point 2 map to original band 14 and point 58.
The receipt checks that source point's coordinates and energy, plus two exact
projection entries: site-3/px (2.2) and site-2/s (0.5). The command returns
`matchedSourcePoint` and both `matchedSourceChecks`; these are synthetic
consistency checks. The reader leaves source authenticity and rights unverified.
Use the same two files in the offline reader. Keep the slice in UTF-8 with
LF line endings because the receipt pins the exact bytes.

For projected data, copy the provider's basis and projection convention into
`projectorDefinition` in the slice (up to 512 characters on one line).
Copy it independently into `expected.projectorDefinition` in the receipt.
An exact match sets `matchedProjectorDefinition` to true. A mismatch withholds
the result. Older slices without this field show an unavailable definition.
Omit both fields for energy-only slices. Raw values retain the supplied scale
even when projection regions overlap.

```sh
node apps/headless/commands/materials-project-bands.mjs inspect selection.json < slice.json
node apps/headless/commands/materials-project-bands.mjs agent < request.json
```

For `inspect`, keep just `expected` and `selection` in the local selection
file (64 KiB maximum). Pipe the slice as its original UTF-8 bytes. Line endings
and trailing whitespace affect the export digest. To change the selected site,
band or path position, edit the selection and its independent comparison values.
Keep the original export and its digest. A second material needs its own task,
slice and receipts.

For `agent`, supply the serialized request above, including `sourceText`.
Agent and single-inspect modes limit standard input to 1 MiB and output to
64 KiB. Pair mode allows 129 KiB for two results and their shared status.
A failed single selection exits with code 1. Inspect mode writes a short error code
to standard error. Agent mode returns the protocol error on standard output
when it can decode the request. The command reads local data only.

## Reopen a saved point

Before sharing, review the receipt in a text editor. Even without the full
slice, the task and material IDs, projector description and individual
source checks can disclose which calculation you studied and its values.
Confirm that the recipient may receive those details. A matching rights
hash identifies a record and supplies no consent to redistribute it.

After the reader displays a result, choose **Save this selection**. Save
the small JSON file separately from the original receipt. It retains the
current spin, band, occurrence, site, orbital and original checks. The slice
and numerical arrays stay outside the file. Reopen it alongside the exact
slice in the panel or pass it as the selection file to `inspect`.

**Clear files and result** removes the panel’s file selections, labels,
values and download link. Copies already saved to disk or copied from
the trace remain under your control. Manage those copies separately.

The SDK returns `inspectionSHA256` for each successful reading. To create
the same receipt in code, use
`{expected:{...input.expected,inspectionSHA256:value.inspectionSHA256},selection:value.selection}`.
The reader recomputes the value from the slice and checks the saved digest.
This binds the result and the checks originally present, including repeated
endpoint positions. Reopen the original unpinned selection to explore other
points. Keep the digest separately to detect replacement of the entire
receipt. A self-consistent file alone cannot authenticate a calculation,
confirm rights or grant permission to run it.

### Check projection order before issuing a custody receipt

From the `.source` root in PowerShell, use `cmd.exe` for byte-preserving
standard-input redirection. `check-order` takes the receipt path before the
slice is redirected to standard input. Run the block together. Each exit check stops the example if a digest or receipt fails. Keep the fixed synthetic paths here. Shell metacharacters in substituted paths can execute commands:

```powershell
$base = 'examples/materials-project-band-custody-synthetic'
cmd.exe /d /c "node apps/headless/commands/materials-project-bands.mjs check-order $base/receipt.json < $base/slice.json"
if ($LASTEXITCODE -ne 0) { throw 'Band check failed' }
cmd.exe /d /c "node apps/headless/commands/materials-project-bands.mjs check-order $base/receipt-diagonal-only.json < $base/slice.json"
if ($LASTEXITCODE -ne 0) { throw 'Band check failed' }
```

The first fabricated receipt returns `orderCheck: transpose-distinguished`:
its off-diagonal b/s value 0.8 differs from the mirror a/px value 0.1. The
second receipt contains only the two diagonal checks (0.2 and 0.9), so it
returns `orderCheck: ambiguous-square`. The SDK exposes this diagnostic as
`inspectProjectionOrder` in
`packages/sdk/src/materials-project-projection-order.mjs`. A successful
diagnostic means it ran; only `transpose-distinguished` establishes that the
retained checks reject a transpose at this point.

`check-order` reports the axis ambiguity without selecting or displaying a
reading. `inspect` is the regular point reader: it reports the selected value
and matched checks, but does not report whether those checks distinguish a
square table from its transpose. For example, the diagonal-only receipt still
lets inspect return its full point reading. This prints identifiers, digests and values. Keep the output private. Skip this step for a warning-only review. For support, type only the permitted order warning:

```powershell
cmd.exe /d /c "node apps/headless/commands/materials-project-bands.mjs inspect $base/receipt-diagonal-only.json < $base/slice.json"
if ($LASTEXITCODE -ne 0) { throw 'Band check failed' }
```

`materials-project-band-custody.mjs --pair-summary` is a separate two-group
custody operation. It reads two five-file groups and returns only each
group's `inspected` or `unavailable` status; it does not diagnose projection
axis order. Its paths follow the `--pair-summary` option, as shown in the
custody section below.

| Result | What to do |
| --- | --- |
| transpose-distinguished | Preserve the independent checks with the original files. |
| ambiguous-square | Replace the second witness with a discriminating one if available. |
| distinct-axis-lengths | Check the provider's axis labels and index map separately. |
| missing-source-checks | Supply two entries from the original record. |
| energy-only | Inspect the energy alone. Site contributions are unavailable. |

A disagreement with the pinned values stops the command before a summary is
printed. The result omits the selected values and stable fingerprints. The
underlying point inspection and custody review still have separate purposes.


When the site and orbital counts are equal, at least one independently
transcribed value must differ from its mirror in the selected table. In the
synthetic `receipt.json`, site b with s has weight 0.8. Its mirror, site a
with px, has weight 0.1. The companion `receipt-diagonal-only.json` shows
that both diagonal values (0.2 and 0.9) survive an axis swap.

If neither entry distinguishes the orders, custody returns VALIDATION_FAILED.
Keep the selected entry and transcribe a discriminating second entry from
the independent record. A transposed table that conflicts with those entries
returns STALE_SELECTION. The basic slice reader can still display the supplied
values. The check covers only the selected point and cannot establish origin.

## Check projection order for two local inputs

Run this from the source root with the bundled synthetic files in PowerShell.

    $base = 'examples/materials-project-band-custody-synthetic'
    node apps/headless/commands/materials-project-bands.mjs check-order-pair "$base/receipt.json" "$base/slice.json" "$base/receipt-diagonal-only.json" "$base/slice.json"
    if ($LASTEXITCODE -ne 0) { throw 'Pair command failed' }

Read phases in request order. The first entry distinguishes a transpose.
The second is ambiguous. Both calls can succeed because a diagnostic can
report uncertainty. Both inputs use the same synthetic slice. Counting
these slots as two independent phase calculations would be incorrect.

The same response is available from inspectProjectionOrderPair([a,b], signal)
in packages/sdk/src/materials-project-band-pair.mjs. Pass an independent
expected, selection and sourceText for each request. Both are snapshotted
before either comparison starts. A bad input returns unavailable with a
short code in that position. Check both statuses even after a zero exit.

This mode omits coordinates, values, file paths, record IDs and digests.
The order of the diagnoses can still identify a private comparison.
Use invented records in support examples. The detailed inspect-pair mode
below prints the successful sibling even if the other one fails.

For a support log that must hide successful sibling diagnostics, insert
`--errors-only` immediately after `check-order-pair`:

```powershell
node apps/headless/commands/materials-project-bands.mjs check-order-pair --errors-only `
  "$base/receipt.json" "$base/slice.json" `
  "$base/receipt-diagonal-only.json" "$base/slice.json"
```

This emits only `{"errors":[]}` when neither input has an error code, or a
sorted array of unique unavailable codes, such as
`{"errors":["STALE_SELECTION"]}`. An empty array reports no input error codes;
it does not qualify either diagnostic. The output has no phase order, labels,
success status or sibling result. The option is valid only in this position
for `check-order-pair`; duplicate or misplaced uses fail before any files are
read and write no standard output.

## Inspect two independently supplied phase pairs

Use `inspect-pair` with a receipt path and slice path for each input:

```sh
node apps/headless/commands/materials-project-bands.mjs inspect-pair phase-a-receipt.json phase-a-slice.json phase-b-receipt.json phase-b-slice.json
```

Each pair is checked against its own exact slice bytes and receipt. The JSON
response retains an inspected result or an unavailable code for each phase;
a stale or missing sibling does not discard a successful inspection.

`inspectMaterialsProjectBandPair` snapshots both requests before the first
digest. If you edit the second site's selection or its expected digests
while the first slice is being checked, the pending result still describes
the original selection. Start a new inspection for the edit. Match each
result to its own `inspectionSHA256` before displaying it.

An unreadable or oversized file affects only its own position. For example,
an oversized second slice returns `phases[1].code === 'RESOURCE_LIMIT'`;
you can still inspect `phases[0].value` when its status is `inspected`.
Cancellation marks unfinished positions `CANCELLED` and omits the caller's
abort reason.

The `reuse` object compares the source and ordered structure digests separately,
even across different material or task labels. Both flags are null when
either inspection is unavailable. Identical
inputs do not establish separate phases. The command makes no band, energy or
physical comparison and assigns no score. Source authenticity and rights
remain unverified as in single-slice inspection.

## Export fields

Supply the exact UTF-8 JSON as `sourceText`. Compare its SHA-256 with the
expected digest kept outside the export. The compact request and parsed
document each have a 1 MiB limit and a 50,000-node limit. Use small slices.
Keep the source offset or index map in the independent method record.

* Use schema `mp-projected-band-slice@1`, `materialId` and `taskId` as
  described above. Include `structureSHA256` for the ordered source structure,
  `methodSHA256` for the method and axis record, `sourceSHA256` for the
  original data and `rightsSHA256` for the rights record.
* Set `sampling` to `line` or `uniform`. Use `coordinateConvention`
  `fractional-reciprocal-includes-2pi`, `energyUnit` eV and an explicit
  `energyZero` identifier. Keep `kpoints` as ordered fractional triples.
* Follow the [pymatgen axis convention](https://pymatgen.org/pymatgen.electronic_structure.html).
  Per channel, `bands` has axes [band, k point] and `projections` has axes
  [band, k point, orbital, ion]. Supply unique ordered `siteIds` and
  `orbitals`. Indices are zero-based within this export. Limits are 256 bands,
  1024 points, 32 orbital labels and 256 sites, subject to the smaller byte
  and node limits. For energy-only inspection set `projections`, `orbitals`
  and both requested labels to null. Never substitute element totals for ions.
* Set `spin` to `nonpolarized` for channel key 1 alone. For `collinear`
  supply both 1 and -1 and select `up` or `down`. Spinor projections
  need a different convention.

## Trace a point to the original arrays

For a subset, include an optional `sourceIndices` object in the hashed export.
Each array maps local positions to distinct zero-based positions in the source.
The order may be noncontiguous. Preserve both occurrences of a path endpoint
even when their coordinates and energies coincide.

```json
{"bands":[10,14],"kpoints":[12,13,58],"sites":[7,2,9],"orbitals":[0,3]}
```

Here local band 1 and point 2 select band 14 and point 58. The reply includes
the selected original indices in `sourcePosition`. With no projections, set
`sourceIndices.orbitals` to null. The reply retains the energy, sets the
selected site and orbital indices to null and reports
`projectionGap: "NO_SITE_PROJECTIONS_IN_SLICE"`. This describes the slice
only. The original calculation may contain additional data.

The workbench labels mapped band, point, site and orbital choices with their
original source indices when `sourceIndices` is present. Repeated path
endpoints keep separate entries even when their coordinates and energies
match. Without a map, the controls show local slice positions only.

To check the selection independently, supply the source, method and rights
digests in `expected` and transcribe `expected.sourcePoint` from the original
record. This synthetic example addresses the last occurrence of the endpoint.

```json
{"spin":"nonpolarized","sampling":"line","bandIndex":14,"kIndex":58,"kFractional":[0,0,0],"energyEV":2,"energyZero":"original-file-zero"}
```

The reader returns `matchedSourcePoint` only when spin, sampling, original
indices, fractional coordinates, energy and energy reference agree exactly.
Use the original reference label. The reader applies no fitted offset. Selecting point 58 while supplying
`sourcePoint.kIndex` 12 fails even at the same energy. The two projection rows
carry no point index. If both occurrences have identical weights and energy,
rows copied from point 12 can still match point 58. Transcribe both rows
from point 58 and retain the original occurrence with your records. With
`sourcePoint` omitted, `check-order` can distinguish the axes while offline
custody rejects the projected selection. Without a map the reader reports
slice indices only and rejects a request for this comparison.

## Compare two original entries

For a projected selection, optionally supply `expected.sourceChecks` with
exactly two independently transcribed entries for the chosen spin, band and
point. Use the slice index map to translate the original positions. For example,
these synthetic rows check opposite off-diagonal entries of a two-site,
two-orbital table with site order site-1, site-2 and orbital order s, px.

```json
[
  {"siteId":"site-1","orbital":"px","siteIndex":0,"orbitalIndex":1,"energyEV":4,"rawValue":0.2},
  {"siteId":"site-2","orbital":"s","siteIndex":1,"orbitalIndex":0,"energyEV":4,"rawValue":0.5}
]
```

If the export includes `sourceIndices`, also provide `sourceSiteIndex` and
`sourceOrbitalIndex` on both rows. These are the original positions before
subsetting. The existing `siteIndex` and `orbitalIndex` address the slice.

Include the selected entry and one different raw value. The SDK and agent
compare labels, indices, energy and raw weights exactly. They return
`matchedSourceChecks` on agreement. An inconsistent entry withholds the
selection. This checks two supplied values only. Independent custody and
the ordering of other entries still require source review.

The result retains the supplied energy and raw projection. Overlapping
projections need not sum to one. Missing weight, charge density, transport,
current and structural correspondence to other sources remain unresolved.
The reader checks array shape and the declared pins. It cannot detect
mislabelled equal-size axes or validate the physics of a supplied export.

## Inspect a declared group of nearly equal-energy bands

At a degeneracy a change of basis can redistribute the individual entries.
Keep the original group together when exporting. Supply its independent
membership and raw values in the selection receipt at `expected.sourceGroup`.
The reader uses the original band, site, orbital and point positions. A second
visit to the same fractional coordinates has its own point index.

For example, this fabricated receipt fragment describes two original rows of
one task. It needs the corresponding two-band slice, a matching source point,
the method, source and rights pins, two independent table controls and the
matching projector description. The unedited example slice has separated
energies and does not satisfy this receipt.

```json
{
  "groupId": "synthetic-doublet",
  "spin": "nonpolarized",
  "kIndex": 58,
  "siteIndex": 9,
  "orbitalIndex": 3,
  "multiplicity": 2,
  "members": [
    {"bandIndex": 14, "energyEV": 2, "rawValue": 2.2},
    {"bandIndex": 10, "energyEV": 2, "rawValue": 1.2}
  ]
}
```

Keep the declaration with the source record. Use 2 to 256 unique original
bands, including the selected one. Group indices are zero-based original
indices. The result lists the local indices too. The raw sum covers this one
site and orbital at one spin and point. The example gives 3.4 in raw units.
Overlapping projectors can exceed one. Normalization and omitted weight
remain unavailable.

The SDK, agent, local command and workbench use the same checks. A missing
exported member, an energy span above 0.000001 eV, an additional band in the
slice within that tolerance of the interval, ambiguous square axes or a
nonfinite total withholds the sum. The selected entry remains readable.
An incompatible receipt or a changed supplied member fails inspection. The
tolerance is a consistency rule for this reader. Exact agreement with supplied
entries cannot establish the full source spectrum, a physical degeneracy,
source authenticity, rights or transport eligibility. The result keeps
`completenessVerified: false`. Saved selections retain the declaration, so
review the member data before sharing them. The minimal custody receipt
reports group status only.

## Check the displayed number against a separate original row

Inspect the slice and selection first. Expand **Check this value against an
original calculation row** under the displayed energy. Choose the separately
retained row, the method record and the rights record, then press **Check
original row**. The original row must use the
[calculation-row format](#check-the-original-calculation-row). Choose the
original UTF-8 bytes. An extra newline changes a record digest. Keep the entire
request within 1 MiB, including JSON string escaping.

For an offline rehearsal use the files in
[`examples/materials-project-band-custody-synthetic`](../examples/materials-project-band-custody-synthetic/).
Every value and task in this example is fabricated.

| Panel field | File |
| --- | --- |
| Band slice | `row-slice.json` |
| Selection and expected digests | `row-receipt.json` |
| Original row | `row.json` |
| Method record | `method.txt` |
| Rights record | `rights.txt` |

Local band 0 and point 0 map to original band 2 and point 4. The nonpolarized
energy is 1 eV. Site a and site b use original positions 7 and 9 of the first
orbital. The raw weights are 0.2 and 0.8. The panel checks both entries in the
original ordering and identifies missing source projections separately from
a slice that omitted them. It compares all four exported weights at this
occurrence, including the two independent controls. Any group needs separate
member evidence.

The check keeps the three file bodies out of the saved selection. The saved
selection still carries its original expected hashes, identifiers, projector
description and raw controls. **Clear supporting records** removes the three
files from the controls without removing the displayed reading. Changing the
selection, replacing either primary file or clearing the result also discards
the record check. A failed record check leaves the slice available for
inspection. A successful check establishes consistency with the supplied bytes.
Source authenticity and permission for each use still require independent review.

The workbench also accepts the property record described under
[task routing](#offline-record-custody-helper). Select the original route JSON
and paste its independently saved lowercase SHA-256 before checking the row.
Both fields are optional together. The route shares the 1 MiB limit with the
other files. Editing either field clears the old result. A route mismatch
withholds the match while keeping the selected value visible for inspection.
The saved selection excludes the private property record and its digest.

## Offline record custody helper

`packages/sdk/src/materials-project-band-custody.mjs` exports the standalone
`inspectMaterialsProjectBandsWithCustody` helper. Pass the existing slice and
selection fields plus exact `sourceRecordText`, `methodRecordText`, and
`rightsRecordText`; `expected.sourceSHA256`, `methodSHA256`, and `rightsSHA256`
must match the SHA-256 of each complete UTF-8 text, including line endings.
Empty or whitespace-only records are rejected. The helper reuses the ordinary
point, two-entry, and projector-definition checks. Full raw control requires a
matched original point, both mapped original entries, and a matched projector
definition. Without projections it returns `energy-only` and identifies
whether the original point matched or was unavailable.

The minimal custody receipt includes record digests, selected identity,
selection, mapped spin/band/point `sourcePosition` when supplied, export and
inspection digests, and explicit `sourceVerified: false`, `rightsVerified: false`,
and `modelAdmissionCount: 0`. It returns no record bodies, paths, or raw band
values. Supplied rights text is evidence only; it
does not grant permission, authorize redistribution, or admit a model.

For an SDK caller with two already available request objects, use
`inspectMaterialsProjectBandCustodyPair([first, second], signal)` from this
module. Each item must contain `expected`, `selection`, `sourceText`,
`sourceRecordText`, `methodRecordText`, and `rightsRecordText`. The function
snapshots both raw inputs before hashing either one, validates each through the
single custody reader, then returns per-slot results and shared reuse checks.
It does not accept caller-created custody receipts. The headless `--pair`
command reads the same five files per group and passes those request objects to
this API. `sameSelection` compares the local selector fields only; equal local
selectors do not imply equal exports or mapped original occurrences.

To replay a workbench saved selection, include its `expected.inspectionSHA256`
with the original expected pins, selection, and five local inputs. Custody
recomputes the inspection digest against those inputs and rejects a changed
selector or mismatched digest as stale. The single-file command, SDK pair,
headless `--pair`, and `--pair-summary` use the same check. Saved selection
receipts remain selectors and integrity checks; they carry no provider,
solver, rights, or model-admission authority.

### Check a saved electronic-structure response

For an authorized lookup, request only `material_id` and `task_id` from the
electronic-structure endpoint for one material. Retain the exact response
and pin its SHA-256 independently. Use the top-level band task described in
the [Materials Project examples](https://docs.materialsproject.org/downloading-data/using-the-api/examples).
The nested DOS task serves a separate calculation.

The offline reader accepts one JSON page shaped like this synthetic example.

```json
{"data":[{"material_id":"mp-149","task_id":"mp-987654321"}],"meta":{"total_doc":1}}
```

Choose the saved response option in the row checker or run

```sh
node apps/headless/commands/materials-project-band-custody.mjs --electronic-property "$digest" response.json receipt.json slice.json row.json method.txt rights.txt
```

The response needs exactly one result containing those two fields. Optional
metadata stays private and any supplied `total_doc` must equal one. All six
files share the 1 MiB allowance. A `matched-identifiers` result ties both IDs
to the checked original row. It leaves sampling, release, collection, group
membership and provider authenticity unresolved. For a selected line or
uniform calculation, retain those details separately using the route below.

### Follow the band property to the task

For an authorized electronic-structure lookup, retain the band task separately
from the calculation row. Use the task for the selected sampling mode. A DOS
task or a material identifier alone cannot establish that link. Save a compact
project record like this synthetic example and pin its exact UTF-8 SHA-256
in the study before preparing the slice.

```json
{
  "schema": "mp-band-task-route@1",
  "release": "fabricated-1",
  "collection": "synthetic panel example only",
  "sampling": "line",
  "bandProperty": {"material_id": "mp-149", "task_id": "mp-987654321"}
}
```

Run the following from the repository root with the saved lowercase digest.

```sh
node apps/headless/commands/materials-project-band-custody.mjs --task-route "$digest" property.json receipt.json slice.json row.json method.txt rights.txt
```

All six files share a 1 MiB limit. The command runs the original row check
and compares material, task, sampling mode, release and collection. A match
reports the digest and sampling mode. This checks consistency with the
supplied record. Provider authenticity and permission still require review.

For a degenerate group, retain the original member values independently in
the pinned task record. Add a top-level `sourceGroup` with the same original
spin, k-point occurrence, site and orbital indices as the selection. For example,

```json
{
  "spin": "nonpolarized", "kIndex": 4, "siteIndex": 7, "orbitalIndex": 0,
  "members": [
    {"bandIndex": 8, "energyEV": 1, "rawValue": 0.35},
    {"bandIndex": 2, "energyEV": 1, "rawValue": 0.2}
  ]
}
```

Read these entries directly from the task before reducing the band set.
The command matches each original band exactly once, in any order. A changed
energy or weight rejects the trace. Check `taskRoute.group.status` separately.
Only `matched-declaration` confirms agreement for all declared members.
A missing independent group gives `missing-independent-record`. A partial
slice or a failed grouping control keeps the result `withheld`. Even a match
leaves completeness of the physical subspace open.

To check a cropped group against the original calculation, save the entire
energy column for the selected spin and original point occurrence before
cropping. Add this optional field to the pinned task route's `sourceGroup`.
The example uses nine synthetic bands and a doublet at original indices 2 and 8.

```json
"bandColumn": {
  "bandCount": 9,
  "energyZero": "synthetic-zero",
  "energiesEV": [-2, 0, 1, 2, 3, 4, 5, 6, 1]
}
```

Use the task's original zero-based band order, including the distant bands.
The reader checks 2 to 1,024 finite energies against the declared count, the
energy reference, every retained band at this occurrence and every group
member. An additional band within 0.000001 eV of the declared energy interval,
including either boundary, withholds the sum in the live projection and
trace. The selected raw projection stays visible. The comparison returns
only the counts `taskRoute.group.column.checked` and `nearby`. A clean scan
covers the supplied column. The provider's original band count, physical
subspace completeness and source authenticity remain unverified.

### Repeat the trace for another phase

Use `--task-pair` once followed by two consecutive sets of the seven
arguments to `--task-route`. Each phase has its own digest, property record,
receipt, slice, calculation row, method and rights file. Each set gets its
own 1 MiB allowance. Keep these inputs private.

Read both `phases` in request order. A valid phase retains its custody receipt
in `value` along with `sourceRow` and `taskRoute`. An unavailable phase reports
a code and leaves its sibling usable. Check both statuses even when the
command exits successfully. For distinct phases expect `reuse.structure` to
be false. Inspect the two values separately. Point and projection agreement
require the same original occurrence. A repeated input can check reuse but
cannot establish a second phase.

For a support record, use `--task-pair-summary` with the same fourteen
arguments. It checks both pinned task routes and their source rows and emits
only the two ordered statuses and a code for each unavailable phase. For
example, a changed first route and a usable second route produce
`{"phases":[{"status":"unavailable","code":"STALE_SELECTION"},{"status":"inspected"}]}`.
Keep paths and digests private in shell history. The five-file groups used
by `--pair-summary` omit the independent task-route records.

### Check the original calculation row

Use `--source-row` before the five paths below when the third file is an
independently retained calculation row. The SDK equivalent is
`compareMaterialsProjectSourceRow(request, signal)`. This opt-in mode expects
the project's compact JSON record. Keep the original bytes and receipt
separate from the normalized slice. Ordinary custody continues to accept
opaque notes.

Record the release, collection and exact task selected by the material's
band property. Copy one spin, band and point occurrence directly from the
calculation, before changing the order or dropping any sites. Preserve the
whole projector table at that occurrence in orbital-major order. Do not
derive this record from the slice being checked. Use the digests of the same
ordered structure and separate method record. Pin the exact UTF-8 row bytes
as `sourceSHA256` in the slice and receipt, then hash the exported slice.

The following example uses fabricated identifiers and placeholder digests.
Replace those placeholders with the 64-character lowercase SHA-256 values.

```json
{
  "schema": "mp-calculation-row@1",
  "release": "synthetic-version",
  "collection": "synthetic-line-bands",
  "materialId": "mp-149", "taskId": "mp-987654321",
  "structureSHA256": "<ordered structure digest>",
  "methodSHA256": "<method record digest>",
  "coordinateConvention": "fractional-reciprocal-includes-2pi",
  "energyUnit": "eV",
  "point": {
    "spin": "nonpolarized", "sampling": "line", "bandIndex": 2, "kIndex": 4,
    "kFractional": [0,0,0], "energyEV": 1, "energyZero": "synthetic-zero"
  },
  "projection": {
    "siteIds": ["a","b"], "orbitals": ["s","px"],
    "projectorDefinition": "synthetic basis",
    "weights": [[0.2,0.8],[0.1,0.9]]
  }
}
```

The reader requires a matched original point even for energy-only slices.
When the original row contains a projection table, the reader checks every
exported site and orbital label at its mapped original index. This includes
sites in an energy-only slice. A reordered subset is valid if the labels
follow the map. A mismatch returns `STALE_SELECTION` even when both controls
use a different orbital. For that spin, band and path occurrence, the reader also
compares every exported weight directly with the original table using the
site and orbital maps. `sourceRow.mappedWeights` counts those cells, including
the two controls. It is zero for an energy-only slice. Missing sites and
orbitals outside the export are excluded. Other bands and repeated endpoints
need their own original rows.

For a projected slice it looks up both independent controls directly in
`weights[sourceOrbitalIndex][sourceSiteIndex]`. Original positions are zero-based.
A conflict withholds the result. A match returns `sourceRow.compared: 2`
and the minimal receipt. When the original record explicitly supplies
`projection: null`, an energy-only result reports `absent-in-record`. When the
original row has a table but the slice dropped it, the reader reports
`omitted-from-slice`. Both cases compare zero weights. Keep the original record
under separate custody. Agreement cannot establish its independence,
authenticity, permission or scientific validity.

### Run the ordinary offline custody check

For an offline synthetic example, run this command from the `.source` root:

```powershell
node apps/headless/commands/materials-project-band-custody.mjs `
  examples/materials-project-band-custody-synthetic/receipt.json `
  examples/materials-project-band-custody-synthetic/slice.json `
  examples/materials-project-band-custody-synthetic/source.txt `
  examples/materials-project-band-custody-synthetic/method.txt `
  examples/materials-project-band-custody-synthetic/rights.txt
```

The CLI reads exactly those five ordinary files, with a one MiB aggregate
budget. It performs no discovery, network request, or file write. These
synthetic record texts demonstrate byte binding only; they establish no source
identity, rights, redistribution permission, or model admission.

The same command also accepts two explicitly grouped custody sets:

```powershell
node apps/headless/commands/materials-project-band-custody.mjs --pair `
  examples/materials-project-band-custody-synthetic/receipt.json `
  examples/materials-project-band-custody-synthetic/slice.json `
  examples/materials-project-band-custody-synthetic/source.txt `
  examples/materials-project-band-custody-synthetic/method.txt `
  examples/materials-project-band-custody-synthetic/rights.txt `
  examples/materials-project-band-custody-synthetic/receipt.json `
  examples/materials-project-band-custody-synthetic/slice.json `
  examples/materials-project-band-custody-synthetic/source.txt `
  examples/materials-project-band-custody-synthetic/method.txt `
  examples/materials-project-band-custody-synthetic/rights.txt
```

Each group has its own one MiB aggregate input limit and is inspected through
the same custody helper as the five-file command. The pair result keeps an
unavailable phase beside a successful sibling. When both inputs were
inspected, `reuse.source` and `reuse.structure` compare their supplied source
and ordered structure digests; `reuse.sameInspection` compares the retained
inspection digests; `reuse.sameSelection` compares the local selector fields;
and `reuse.sameMappedOccurrence` compares the matched source, material, task,
structure, spin, band and original point indices. The last value is `null`
when either inspection lacks a matched original point and source map. Every reuse value is `null`
when either inspection is unavailable. These checks distinguish identical
supplied readings and repeated mapped point occurrences. They do not establish
independent methods, physical phases, source authenticity, rights, or permission
to reuse data. The receipt modes emit no raw record contents or paths, and
supplied rights remain unverified evidence.

For the same mapped occurrence, check `pointAgreement` before comparing the
two exports. A `conflict` lists which supplied fields disagree (`sampling`,
`energyZero`, `energyEV`, or `kFractional`). Recheck those fields against the
original calculation before using either value. Both receipts remain available
for diagnosis. A `consistent` result means exact agreement on those four fields
only. Distinct or
unresolved occurrences yield `null`. The private `--pair-summary` still emits
only phase statuses and failure codes.

When those fields agree and both slices have projections, `projectionAgreement`
compares every shared cell at that spin, band and path occurrence. It joins
the original site and orbital indices, so reordered subsets can overlap even
when their two independent axis controls differ. `compared` counts shared cells.
`conflicts` counts each shared cell once if its site label, orbital label or
unnormalized weight differs. Two complete 2 × 2 tables give four comparisons.
If only one site and orbital overlap, one match leaves the other cells open.
The report excludes the raw table and does not certify the basis.

Different method digests, different projector definitions and disjoint tables
yield `different-method`, `different-projector` and `no-overlap` respectively
with zero comparisons. Missing projections or a missing or conflicting point
agreement yield `null`.

For example, two slices can both select local point 1 at the same fractional
coordinates. If their maps and independently checked point receipts identify
original points 58 and 59, expect `sameSelection: true` and
`sameMappedOccurrence: false`. Keep both path occurrences. Conversely, hold
point 58 fixed and change the original site from 7 to 8 or the original
orbital from 0 to 1 with corresponding checks. Both flags can then be true.
Before comparing projections, look up the selected site and orbital in each
slice’s source indices and compare the projector definitions. A point match
alone cannot identify a projection entry or establish model equivalence.

For support logs that need to confirm only whether each input group was
inspectable, use the opt-in summary form:

```powershell
$base = 'examples/materials-project-band-custody-synthetic'
$group = @(
  "$base/receipt.json",
  "$base/slice.json",
  "$base/source.txt",
  "$base/method.txt",
  "$base/rights.txt"
)
node apps/headless/commands/materials-project-band-custody.mjs --pair-summary @group @group
```

This example supplies the same five files twice. Two `inspected` entries
count successful input slots. They can describe one calculation with one
method. Before claiming independent methods or distinct physical phases,
check the original calculation records and structures. For a projection
claim, also check the selected slice and axis order in the full evidence.

It takes the same ten explicit paths in two five-file groups, applies the
same independent one MiB limit and custody inspection to each group, and
returns only each slot's `inspected` or `unavailable` status. An unavailable
slot includes one bounded code: `CANCELLED`, `RESOURCE_LIMIT`,
`STALE_SELECTION`, `UNSUPPORTED_SPIN`, or `VALIDATION_FAILED`. It omits the
receipt, identifiers, digests, values, reuse comparisons, and input paths.
Use the ordinary command or `--pair` when the full inspection receipt is
authorized and needed.

The summary makes its output suitable for a lower-detail support record; it
does not erase the command's explicit input paths from the local shell's
history or process invocation record. Use paths appropriate for the intended
support channel and review local command history under its normal access
controls.

The summary token is accepted only as the first argument with exactly ten
following paths. If `--pair-summary` appears elsewhere, the command rejects
the layout before reading any positional input. The focused CLI tests derive
saved-selection receipts from a successful baseline inspection, then check
single, paired, and summary replay. They also change a saved selector and
confirm stale rejection while the valid sibling remains available. The tests
check both one-slot failure orders, separate failures,
and exact summary output without identifiers or energy values. A synthetic
square-axis case transposes the projection table, repins the changed export,
and supplies only diagonal checks; custody rejects it in either pair slot
while preserving the other slot's result. This is a control-path test, not a
provider calculation or scientific claim.

## Scalar and collinear energy-only refined velocity review

`inspectEnergyOnlyBandVelocityEvidence` accepts the bounded
`mp-energy-only-refined-band-velocity@1` packet. It composes the existing
Materials Project band reader with `inspectRefinedBandVelocityEvidence`.
It reads no provider, runs no solver, and creates no projection data.

Supply the exact energy-only slice and its export, structure, method, source,
rights, task, and source-point pins. Include the original source-index maps,
the source channel's full contiguous band inventory and declared count, a
caller-declared state/continuity pair, and the spin-specific selection. The
selected band number passed to the refined reader is the original source band
index plus one. The saved selection retains its exact original k occurrence
and spin. The output also returns `exportSHA256`, `inspectionSHA256`, and the
method, source, and rights digests.

Declare direct-lattice rows in angstroms and reciprocal-basis rows in inverse
angstroms. The supported reciprocal convention includes 2π. Each direct row
must pair with its reciprocal row to 2π and with the other rows to zero. The
selected center must be nonzero Cartesian k because the existing refined
reader requires a nonzero reference point. Supply three nested step sizes
with six Cartesian plus/minus samples each. The reader maps each fractional
sample through the declared reciprocal rows, checks all 19 source occurrences
are distinct by original row and modulo integer reciprocal translations within
the Cartesian point tolerance, rejects a center equivalent to Γ, checks the
full supplied selected spin channel for a near or
order-changing crossing, and requires a separately identified derivative.
The source must be uniformly sampled; a path-only slice is withheld.

Nondegeneracy and isolated-state continuity remain caller declarations and
are reported as unverified. Stable order at the 19 supplied positions does
not establish continuity between positions. Source identity and rights pins
bind supplied bytes only. A `consistent-unverified` result is not a velocity
prediction, independent provenance, physical validation, scientific
qualification, or model admission.

The bounded first-party JSON agent method is
`catalogue.materials-project-energy-only-band-velocity`. Send protocol
version 1 with one packet in `arguments`. The local headless command supports
`agent` for the JSON envelope, or `inspect <request.json>` with the energy
slice on standard input. Each input and output is capped at 1 MiB and 64 KiB
respectively, with a 15-second command deadline. The command uses only the
first-party reader and local supplied bytes. Cancellation, stale selection,
crossing, unsupported spin, path-only, resource-limit, and malformed-input
failures return bounded codes without private diagnostics.

### Review the supplied velocity evidence in the workbench

After inspecting an energy-only uniformly sampled slice, expand **Review
supplied energy-only velocity evidence**. Choose one local JSON claim file
with schema `mp-energy-only-refined-band-velocity-claim@1`. It contains the
binding `exportSHA256`, `inspectionSHA256` and exact `selection`, plus the
packet fields `pathOnly`, `sourceBandCount`, `reciprocalConvention`,
`geometry`, `stateDeclaration`, `stencil`, `derivative` and `velocity`. The
workbench checks the binding against the current inspected export and saved
selection, then supplies that exact slice, receipt and selection to the same
SDK reader used by the headless and JSON agent interfaces. Evidence files are
parsed as JSON data; they are never evaluated.

Changing the slice, receipt, selected spin, band or point clears and aborts
the review. A repeated coordinate at a different original k occurrence still
needs its own matching saved selection digest and claim binding. The claim
and inspected slice share the SDK's 1 MiB combined input bound. The visible
result retains energy zero, every signed derivative and velocity component,
the three gradient levels, and the reader's derivative, refinement and
velocity comparison tolerances. An optional full ordered structure record is
checked by the existing core ordered-structure and owned Structure schema
validators, then by its canonical record digest, with its lattice rows
compared against the velocity geometry. Duplicate site IDs, invalid elements,
partial or mixed occupancy, invalid phase identity or provenance, and any
nonperiodic axis are refused for this three-axis bulk packet. This binds
caller-supplied data and does not authenticate its source. Lattice-only claims
are labelled explicitly and make no ordered-structure authentication claim.
No uncertainty estimate is
supplied; these tolerances are not uncertainty. Caller-declared nondegeneracy
and continuity, source provenance, rights and physical meaning remain
unverified. The panel does not establish scientific qualification or execute a
solver.
