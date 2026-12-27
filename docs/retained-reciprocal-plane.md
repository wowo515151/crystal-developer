# Retained reciprocal-plane operation

## Inspect a declared basis

### Inspect a supplied band row

Call inspectSuppliedBandRows from the retained-cell native module or use
dispatchSuppliedBandRowsAgent with method catalogue.inspect-supplied-bands.
First send exactly the same pinned cell and assignments as for the declaration
inspector, omitting projection. Only a complete unverified declaration yields
a binding. Save this exact string when preparing the table. It includes the
pack identity, structure digest, external geometry and ordered claim draft.
It binds order and source, and cannot authenticate the operator or the file.
Never update a binding to make a stored table fit a different declaration.

Pass the same request with projection containing exactly binding, convention
("exclusive-diagonal-fractions@1"), energyUnit ("eV"), energyZero (a named
zero), evidence and rows. The workbench accepts this inner object directly.
Each row supplies k in fractional coordinates [-0.5,0.5), spin (up, down
or unspecified), positive integer band, finite energy and a weights array
in ascending explicit orbital index order. The k, spin and band tuple must
be unique. Provide 1–128 rows within 64 KiB. The SDK request is limited to
96 KiB, including the envelope for agents.

Optionally send selection alongside projection with k, spin, band, siteId
and orbitalIndex to retrieve selectedShare. This requires an exact row and
site-index match. The table remains available in the same response.

In the workbench, choose a wave vector, spin, site and orbital to compare
all supplied bands for that point and spin in input order. The table marks
the selected band and uses the supplied energy reference. Editing the
input clears the comparison until you inspect it again.

The second table holds the band number, spin, site and orbital fixed.
It lists each distinct supplied fractional k point in first appearance
order. A missing band or spin leaves an explicit gap. For example, if
only band 1 was supplied at the second point, selecting band 2 at the
first point leaves the second energy and all its weights unavailable.
The same band index can change orbital character through a crossing.
This comparison supports discrete inspection only. Inferring velocities
requires additional sampling and a justified band correspondence.

This view reads mutually exclusive diagonal fractions, each in [0,1] with
sum at most one. It shows the raw site subtotal, individual share and
unprojected remainder. It never rescales the values. Leave unrelated
channels and unsampled points absent. No interpolation, coefficient
reconstruction, orbital shape, scientific qualification or solver is implied.

Inspect a retained cell first. Use its pack, structure ID, source record and
structure digest together. Supply an independent same-basis cell and an array
of rows. Each row needs orbitalIndex, externalSite, siteId, label and evidence.
The first two are one-based integers. siteId names the retained site that
uniquely corresponds to the external row. Labels and evidence are trimmed
strings limited to 64 and 256 characters. Supply at most 256 rows within
16 KiB. Orbital indices cover 1 through the row count exactly once. Several
orbitals may share one site. Geometry never supplies orbital order.

The native retained-cell module exports inspectDeclaredOrbitalBasis with
structureId, structureSHA256, pack, externalCell and assignments. The separate
dispatchDeclaredOrbitalBasisAgent entry uses catalogue.inspect-orbital-basis
with one such argument. The existing compare-cell request stays closed.

Full-cell review expects a declaration per site. Partial projections remain
inspectable with zero-count sites and an incomplete checklist. This rule
only describes the checklist. Completeness establishes neither physical
identity nor distribution rights. No model is admitted.

The opt-in native SDK exports `executeRetainedReciprocalPlane` from
`packages/sdk/src/retained-reciprocal-plane-native.mjs`. Supply one retained
structure ID and an explicit primitive Miller-index triple. The serialized
agent accepts protocol version 1, method `catalogue.reciprocal-plane` and one
such argument.

The operation obtains the fixed source-bound projection, then uses the shared
native chain scheduler and existing first-party reciprocal-plane operator.
The result binds the source pack and structure, projected geometry, indices,
method, units and artifact hash. Unsupported cells, missing IDs and cancelled
requests are rejected before computation. The reciprocal convention omits 2π.

This is a native-only cell-geometry calculation. It establishes no measured
property, equilibrium structure, physical phase match or scientific
qualification. The public route and portable Chain E evidence are unchanged.

The SDK response and serialized agent's successful value retain the source
notice in `result.inputs.projection.source.sources`. That array includes
JARVIS-DFT, NIST, Figshare DOI 10.6084/m9.figshare.6815699.v11, the source
URL and hash, and the CC BY 4.0 license and link. The projection also retains
the pack and structure identities, declared indices and site mapping. It wraps
fractional coordinates into the unit cell for operator input and records the
original fractional coordinates and their Cartesian conversion in angstroms.
The plane calculation uses the source lattice and omits 2π.

When sharing a standalone plane artifact, carry the source notice and
projection identity from the response alongside it. Credit the source, link
the license, and indicate the coordinate projection and plane calculation.
The artifact's hash alone cannot convey attribution or these changes.

The companion [structure](retained-structure.md) and
[geometry projection](retained-geometry.md) interfaces list and inspect the
28 retained JARVIS records and project 25 eligible cells. The projection
requires complete three-dimensional ordered cells of at most 12 sites. The
excluded records JVASP-42723, JVASP-43052 and JVASP-87336 have 28, 14 and
30 sites respectively. Projection alone does not execute an operator.

The hosted native-only [plane check](https://github.com/wowo515151/crystal-developer/actions/runs/51457749782)
at `67e5ef4f` completed JVASP-1002 (100), JVASP-10076 (010) and JVASP-1219
(111). The SDK and serialized agent matched the source-bound results and
checked reciprocal duality and d-spacing at relative tolerance `1e-9`.
Unsupported, missing, invalid and pre-cancelled requests were rejected.
The [listing](https://github.com/wowo515151/crystal-developer/actions/runs/51455188726)
and [projection](https://github.com/wowo515151/crystal-developer/actions/runs/51456611581)
checks provide separate evidence. Public route activation, portable Chain E,
strict types and physical qualification remain open.

## Project-free owned-workbench use

In the owned workbench, the retained-plane panel can list the fixed JARVIS
catalogue, check an explicit structure and Miller-index selection, and run the
same native reciprocal-plane operation when no project is open. It uses the
existing verified catalogue registry and admits only the fixed retained pack.
Save, saved-record lookup and export require an open project. Package
inspection works with an empty workspace.

Choose **Load retained structures**, then use **Formula** to narrow the list.
The retained catalogue has 14 formulas and two structures per formula. For
example, both TiO2 cells have six sites. Choose JVASP-104 or JVASP-5 by its
source ID. A formula and site count alone cannot identify the cell.
Changing a filter clears the previous calculation. If the exact source ID
still matches, the selector keeps that record selected and refreshes its
reference-only source details, and its cell and eligibility checks remain
available; if it no longer matches, selection clears and both checks disable.
Select **All formulas**
and **All structures** to see all 28 records. The plane calculation accepts at most 12 sites.

## Find a candidate electronic model

Under **Electronic method, then candidate filter**, choose **JARVIS-WTB 3D
v1 · filename candidates only** to see JVASP-1002, JVASP-48 and JVASP-5.
Choose **Si** in **Formula** to isolate JVASP-1002. Choose **No matching
filename** to show the other silicon cell. Plane screening uses the
intersection of the two filters. Changing either one clears the table.

The [browser check](https://github.com/wowo515151/crystal-developer/actions/runs/51576646831)
used the source ID to join 28 cells with a snapshot of 1,407 filenames
from three versioned article lists. The byte count is the listed archive
size. A matching ID allows a reviewer to look up the file. Before using it
for bands, verify the cell, ordered sites, spin and orbital basis. No file
in this screen has passed those checks.

For one of those three IDs, choose **Inspect source cell and sites** and
expand **Reference for electronic cell comparison**. The read-only JSON
preserves full precision and source site order. To check the reference hash,
serialize just `retained` with JavaScript `JSON.stringify` in its original
key order, UTF-8 encode it, then take SHA-256. The [hosted reference check](https://github.com/wowo515151/crystal-developer/actions/runs/51577174095)
compared all three cells with the native reader and verified that changing
the selection removed the previous reference. The listed MD5 describes
the external archive. It cannot verify a cell transformation.

### Compare another site order

Use the read-only **Reference for electronic cell comparison** as a format
example. The comparison input is one JSON object with `structureId`,
`sourceRecord`, `periodic`, `lattice`, and `sites` at the top level. Copy the
corresponding values from the reference: `structureId`, `periodic`, `lattice`,
and `sites` come from its nested `retained` object, while `sourceRecord` is a
separate sibling field. Do not paste the nested `retained` object by itself.
For an independent check, replace the geometry with the candidate cell while
keeping the selected structure ID and source record. Use the same origin and
basis, three periodic flags, angstrom row vectors and fractional coordinates,
then choose **Compare cell and site order**. The comparison's geometry is
checked at component tolerance 0.000001 and whole-cell translations of sites
are allowed. The reference digest is computed over only the nested `retained`
object, serialized with `JSON.stringify` in listed key order and UTF-8 hashed;
the sibling `sourceRecord` is checked separately and is not part of that
digest.

For example, a result of **2, 1** maps the first supplied site to retained
row 2 and the second to row 1. Each element and position must match one
unused row uniquely. Whole translations along periodic axes are allowed.
The per-component tolerance is 0.000001 Å for lattice entries and
0.000001 fractional units for positions. Each fractional component must
lie between −1000 and 1000. Text is limited to 16,384 characters.

The comparator reads geometry locally and clears the mapping on edits.
Changing structures clears the pasted text. The result leaves model
availability, file provenance, spin and orbital order unresolved. The
[hosted check](https://github.com/wowo515151/crystal-developer/actions/runs/51588824184)
uses reordered, translated copies of the three reference cells. Independent
electronic archive cells are still needed.

The native SDK function `compareRetainedCell` and serialized agent method
`catalogue.compare-cell` call this same correspondence check after re-reading
the retained selection by structure ID, source hash and pack snapshot. They
return cell, species and site mapping evidence separately. Reordered sites
and whole-cell translations are accepted only when every correspondence is
unique in the same row-vector basis and origin. A changed basis, wrong
species, duplicate site or mismatched source identity yields no qualified
map. Caller-supplied geometry establishes no electronic model or physical
property.

## Find structures for a plane

1. Load the catalogue. Choose **All formulas** or a single formula.
2. Enter primitive Miller indices such as **0, 1, 0**. Each index must be
   an integer between −20 and 20. The all-zero triple is invalid.
3. Choose **Check matching cells for this plane**. The table gives the
   source ID, site count and eligibility or exclusion reason. Select
   **Show eligible cells only** to narrow the choices.
4. Select a row, check the specific input and choose **Calculate plane**.

## Project-free electronic eligibility

The retained-structure view works without creating a project. Its formula,
exact-record and JARVIS-WTB filename filters cover all 28 retained records:
three exact filename candidates and 25 records with no matching filename.
Inspecting a selected record reads its retained cell and uses the shared
electronic prerequisite evaluator. Optional input evidence is entered as a
JSON object. Unknown fields and incompatible claims remain visible as blockers.

The bounded inspection report is available as copyable JSON and does not need
a saved project. It retains the selected structure, pack and source identities,
method candidate status, prerequisite results, blocker count and the zero
model-admission count. A matching filename is only an index lead: no archive
or electronic model is opened, and none of the 28 records is admitted for an
electronic calculation. Changing the selected record or input evidence clears
the displayed report. Native SDK and serialized-agent eligibility calls use
the same evaluator and keep their stale-selection and unknown-field controls.
   Editing the formula or indices clears the screen. Each calculation is
   explicit. An electronic file candidate needs separate qualification.

For a comparison, choose **Calculate matching eligible planes**. This
uses the same operator for each eligible row. **Cancel** keeps completed
rows in the table. The current dispatched calculation is marked cancelled;
eligible rows still queued are left pending. Choose the comparison button
again to retry the cancelled row and process remaining pending rows. Expand
**Artifact hash** to identify the result for a given cell. Exclusions retain
their input reason. A failed calculation has no spacing. No comparison result
is automatically saved.

To keep an interrupted comparison for later inspection, choose **Retain
comparison history locally** after screening or cancellation. The snapshot is
stored in this first-party browser profile, up to 64 KiB. It contains the fixed
pack identity, indices, structure IDs, site counts, projection bindings, row
states and completed display values. It is not sent to a server or saved in a
project. Browser site-data removal or a different profile removes access to it.
Choose **Forget retained comparison** to remove that exact app-owned history
key from the current browser profile. The action clears retained history shown
in the comparison rows and invalidates pending history reads or writes. It
keeps current live comparison values, an active calculation and source-cell
inspection intact. If browser storage is unavailable, the view reports that
the removal could not be confirmed. It never clears unrelated browser storage.

After reopening the same workbench, load the catalogue and reproduce the same
formula and electronic-index filters and Miller indices. Choose **Check
matching cells for this plane**, then **Inspect retained history**. Inspection
checks the snapshot digest and current pack, selection, structure IDs, site
counts, eligibility and projection bindings. A mismatch rejects the snapshot.
Any prior distance or artifact hash is still untrusted, inert history; it is
shown only as a historical display. Inspection runs no operator and does not
mark a row complete. Choose **Calculate matching eligible planes** to
explicitly recompute the eligible rows with the current first-party operator.
Excluded rows remain excluded. This is a restartable comparison record, not a
trusted scientific checkpoint or physical qualification.

Each index triple refers to the original source basis of that row.
Two cells with the same formula and Miller indices can describe different
physical directions. Verify the basis correspondence before interpreting
differences. Distances here are in angstroms.

After a comparison, choose **Show exact comparison JSON** to display a
read-only, in-page serialization of the current rows. Completed rows carry the
exact source-bound operator inputs, source structure hash, projection binding,
and full-precision output artifact. Excluded, failed, withheld, and cancelled
rows state their outcome without inventing an output. A row cancelled after
dispatch has reason `comparison-cancelled-after-dispatch`; a queued row left
unstarted by cancellation has status `withheld` and reason
`comparison-cancelled-before-dispatch`. Completed rows retain their output
and have no cancellation reason. The view preserves the
current row order and offers no download or clipboard action. It excludes
project metadata and retained-history annotations;
history is never treated as live calculation evidence. Editing the plane
indices or changing the selection, pack, or next comparison clears the display.

Use **Inspect source cell and sites** before requesting a calculation.
Lattice rows are in angstroms. Each site's fractional coordinates refer to
those rows, in the source order. The tables show six decimal places. Expand
**Full precision and source identity** to see the values used by the reader,
the source citation, pack identity and structure hash. Switching cells or
formulas clears the previous details.

The [hosted catalogue check](https://github.com/wowo515151/crystal-developer/actions/runs/51567562779)
inspected all 28 cells and 203 sites in a fresh browser and compared each
cell digest and site count with the native reader. This includes 30-site
JVASP-87336. A source cell can be inspected even when the plane check
rejects its size.

## Inspecting a saved study in a different session

Save the displayed plane study in a project. Choose **Export project package
locally** and copy the complete JSON into a private location. The export
includes project history and may contain unrelated inputs. Check it before
sharing. In another browser profile, open the same workbench and paste
the JSON under **Inspect a plane study**. Choose **Inspect package without
execution**. The reader uses an in-memory store. It checks integrity and
displays records from the last saved revision without importing the project,
fetching the referenced pack or running the calculation.

The inspection summary shows the revision count, other authored records in
the latest revision, package completeness, missing required entries and
session log availability. Expand the JSON under `disclosure.content` to
check each entry's type, size, hash and omission reason. Inspect the original
history privately before sharing. These counts alone cannot identify personal
information. Compare the declared replay requirements with the dependencies
available in the receiving workspace.

The dependency summary counts references and unresolved licenses. Check the
individual IDs, versions and hashes in the details. A reference-only pack
requires a separate compatible copy for replay. An unresolved license gives
no redistribution permission. A saved result can be inspected while those
dependencies are unavailable. **Clear package** removes the text and result
from this view and cancels pending inspection. Editing the input also clears
the prior result. Opening or changing a project resets the package view.

For a working copy, choose **Review for restore as a new project** after
all plane records pass inspection. This moves the text to the workbench's
restore panel for a separate integrity check. An existing review of another
package takes precedence. Keep the original file for its dependency ledger.
Choose **Restore as new project** to save the copy. Record its new project ID
before leaving. The original study retains the authoring project's ID and
record hash. Open the new ID and choose **Read saved plane studies** to
inspect that history. Reference-only data and unresolved rights can still
block replay after a successful restore.

To export the restored copy after closing Chrome, use the same profile and
workbench address. Open the new ID, export and inspect the JSON. The package
identifies the copy. Its plane record still identifies the original authoring
project. The [hosted restart check](https://github.com/wowo515151/crystal-developer/actions/runs/51562985589)
verified this distinction for JVASP-104 and compared both the data reference
and the unresolved license after reopening. A reference alone cannot supply
the underlying data in a new profile.

## Compare a fresh result with a saved study

Choose **Read saved plane studies** in an open project. Load the catalogue,
select the source ID and indices, then check and run the plane. The workbench
skips different selections and checks the input and method hashes before
comparing the complete observation. A difference can occur even if the two
spacings agree. The original browser runtime is unknown. Reading a study
only inspects the record and leaves execution under your control.

The [current-build check](https://github.com/wowo515151/crystal-developer/actions/runs/51576642582)
reproduced the silicon (1, 0, 1) observation, skipped the other structure
and changed indices, and cleared the comparison on edit and cancellation.

The [two-study browser check](https://github.com/wowo515151/crystal-developer/actions/runs/51564073064)
saved TiO2 JVASP-104 with indices [0, 1, 0] and Si JVASP-1002 with [1, 0, 1]
in consecutive revisions. Both records survived a second restore into
another profile. They share one data reference and one rights entry.
The test verified geometric observations and package continuity. It
did not evaluate electronic states or transport.

The hosted [project-free check](https://github.com/wowo515151/crystal-developer/actions/runs/51513677095)
at `b48c3037` selected JVASP-104 with indices `[0, 1, 0]`. Its result matched
the native source-bound calculation. Projectless operation, unsupported
12-site rejection, cancellation and stale-selection suppression passed. This
did not open or save a project. The separate Chain E page and public route
remain unchanged and do not expose this JARVIS selector. No measured-property
or physical qualification is established.

## Native SDK path from the retained pack to an inert study

The installed first-party SDK exposes the same fixed catalogue through three
small native modules. This walkthrough describes the call and record shapes;
it is not a claim that this exact sequence was run in the hosted workbench
checks linked below. Use the installed release's files, with no caller URL,
catalogue registry, supplied coordinates or solver plug-in:

```js
import { inspectRetainedStructure } from './packages/sdk/src/retained-structure-native.mjs';
import { projectRetainedGeometry } from './packages/sdk/src/retained-geometry-native.mjs';
import { executeRetainedReciprocalPlane } from './packages/sdk/src/retained-reciprocal-plane-native.mjs';

const catalogue = await inspectRetainedStructure({ operation: 'list' });
const structureId = 'jarvis:v11:f9e0a3309f0000d5de1ec9e49c93963109ea45e63f451103f8f6595d2eabf7f5:JVASP-104:structure';
const selected = await inspectRetainedStructure({ operation: 'inspect', structureId });
const millerIndices = [0, 1, 0];
const screen = await projectRetainedGeometry({ structureIds: [structureId], millerIndices });
if (screen.entries[0]?.status !== 'projected') throw new Error('Cell is not eligible');
const observation = await executeRetainedReciprocalPlane({ structureId, millerIndices });
```

`catalogue.pack` identifies `crystal:real:curated-v1`, version
`v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955`,
and manifest SHA-256
`1a347d14de82845259eda5091a8dca05232888c6291fa7b070728703a40b79f3`.
The list returns source structure IDs; `selected.structure` supplies the
ordered source cell, while `selected.structureSHA256` and `selected.sources`
bind its source record. A formula label is not an identity. The example uses
the source ID for JVASP-104 and its explicit primitive Miller triple.

Projection is the precondition check, not an operator run. Its top-level
`scope` is `operator-input-projection-only` and
`operatorExecution` is `not-run`. Each entry is `projected`, `missing`, or
`unsupported`; an unsupported entry has a `reason`. The existing contract
requires three periodic axes, 1–12 ordered fully occupied sites and accepted
cell geometry, plus three integer indices in −20…20 whose gcd is one. For the
28-cell retained pack, 25 cells pass and three are excluded by site count:
JVASP-42723 (28), JVASP-43052 (14), and JVASP-87336 (30). These are geometric
input rules, not electronic-model eligibility.

The native operator result is the `observation` returned above. Its JSON
bindings are:

| JSON path | Meaning |
| --- | --- |
| `result.inputs.projection.source` | Pack, source structure ID and hash, source attribution and license |
| `result.inputs.projection.bindingSHA256` | Digest binding the source, operator input and site mapping |
| `result.inputs.projection.geometry` | Projected lattice, fractional sites and source site mapping |
| `result.inputs.projection.operatorInput` | Validated first-party operator input |
| `result.results[0].artifact.sha256` | Digest of the output artifact value |
| `result.results[0].artifact.value.projectionSHA256` | Projection digest repeated into the output |
| `result.results[0].artifact.value.plane` | Reciprocal basis/vector, plane family, cell geometry and d-spacing |
| `result.results[0].receipt` | Method, input/projection hashes, convention, units and geometry-only scope |

For a project save, the application calls
`runRetainedPlaneStudy(catalogue, { structureId, millerIndices })` and passes
that original live object to
`saveRetainedPlaneStudy(session, live, projectId, revision, selected)` while
the project and selection still match. The SDK function's structurally
equivalent return is not that issued save handle. A parsed or imported JSON
copy does not acquire live save authority. A stored
record has top-level `kind: "retained-jarvis-plane-study@1"`, `version`,
`projectId`, `baseRevision`, `selection`, `observation`, `attribution`, and
`sha256`. `selection` contains exactly `structureId` and `millerIndices`.
`verifyRetainedPlaneRecord` validates integrity and declared bindings without
opening the catalogue or executing an operator. Likewise,
`inspectRetainedPlaneRecords(records)` returns `authority: "none"` and
`executed: false`; its `integrity-checked-untrusted` status is not execution
permission or scientific validation.

Hosted evidence remains bounded to its actual surfaces. The
[owned-workbench project check](https://github.com/wowo515151/crystal-developer/actions/runs/51655037419)
at source `83d01102d9d3b0d646a06c41cc9991d2c4eed1b7` selected JVASP-104 with
`[0,1,0]` and reported displayed/saved/exported/reopened parity. Its receipt
binds source projection `5ebe0bd87a03c633661431c5e355e1eebfb3111b4ef0000bd3545829b4d72803`
and artifact `853ff15e9016e0723b478dfa384c37d66aabce06a9ac5e35419c297ada903179`.
It covered the workbench native-only geometry path, not a direct SDK sample
run or historical replay. Its retained pack dependency was reference-only
and rights unresolved; project inventory was unknown and session events were
not retained.

The separate [project-free snapshot reinspection](https://github.com/wowo515151/crystal-developer/actions/runs/51647013710)
at `9354a9de` covered 28 cells, 203 sites, 25 eligible rows and three
exclusions. It rejected stale snapshots and confirmed that inspection did
not execute or auto-resume calculations. It is evidence for selection and
inert-record boundaries, not another reciprocal-plane operator run. Neither
check establishes orbital physics, electronic transport, measured properties,
physical phase matching or scientific qualification.

The [direct native SDK walkthrough qualification](https://github.com/wowo515151/crystal-developer/actions/runs/51658340863)
at source commit `47bceff7843c81245ca79a0474fc81a5c70c567a` ran the exact
`installed-sdk-example-projection-and-plane` case from the example above.
It used structure ID
`jarvis:v11:f9e0a3309f0000d5de1ec9e49c93963109ea45e63f451103f8f6595d2eabf7f5:JVASP-104:structure`
and indices `[0,1,0]`. The hosted report recorded a projected input, completed
first-party reciprocal-plane operation, and exact serialized-agent parity.
Assertions also bind the six-site source cell, its structure hash and CC BY
4.0 attribution, projection digest, output artifact digest and receipt method.
The run pinned runtime graph SHA-256
`d2103277c2d5f00e5521b1ad9677fbd7093d7cfbd8b2327af214226c73ce7793` and ran
the existing source-bound positive and unsupported, invalid and cancelled
cases. This verifies the native SDK geometry path on that hosted build; it
does not establish orbital physics, electronic transport, measured
properties, physical phase matching or scientific qualification. Production
guest and strict-type checks were not run.

## Check electronic-model prerequisites without opening an archive

The method-first index is a filename lookup, not an orbital database. On the
hosted owned-workbench, load the retained catalogue, choose **JARVIS-WTB 3D
v1 · filename candidates only** under **Electronic method, then candidate
filter**, then select the source ID JVASP-1002 (Si). Its exact filename
candidate is file
23102750 in article 12473168. JVASP-48 and JVASP-5 are the other indexed
exact-record candidates. The index contains 28 retained structures and three
candidate IDs; 25 structures have no matching filename. A shared formula or
site count never substitutes for an exact source ID.

### Reproduce the primitive-cell screen

Run `node --experimental-strip-types scripts/check-retained-electronic-reference-cells.mjs`
from the source directory with Node 24. It reads the retained structure shard
and the candidate index. The comparison uses the primitive columns on the
linked NIST JARVIS pages, checked December 25, 2026. Lengths are in ångströms,
angles in degrees and the computed self-consistent gaps in eV.

| Source | Sites | a, b, c | α, β, γ | Source gap |
| --- | ---: | --- | --- | ---: |
| [Si](https://www.ctcms.nist.gov/~knc6/jsmol/JVASP-1002.html) | 2 | 3.885, 3.885, 3.885 | 60, 60, 60 | 0.731 |
| [C](https://www.ctcms.nist.gov/~knc6/jsmol/JVASP-48.html) | 4 | 2.465, 2.465, 6.696 | 90, 90, 120 | 0.008 |
| [TiO2](https://www.ctcms.nist.gov/~knc6/jsmol/JVASP-5.html) | 6 | 4.632, 4.632, 2.972 | 90, 90, 90 | 1.769 |

For silicon, the conventional cubic cell has eight sites and 5.494 Å
edges. Its two-site primitive cell has a different basis. Keep that
distinction when interpreting fractional k points. The one-site silicon
record has a 20 Å box. The alternative six-site TiO2 record has two
3.808 Å edges. Both alternatives fail the direct source comparison.

The screen checks the stored site-order hash and rounded lattice metadata.
The gaps identify the source calculation. Independent band validation still
requires separate energies for the reserved wave vectors. An external model
needs its own site map, basis, spin convention and reuse evidence.

### Inspect an exact catalogue candidate

To exclude other elements, use `only:Ti O`. This keeps titanium oxides
while excluding cells that also contain calcium. Use `elements:Ti O`
to include those cells. Neither query fixes stoichiometry or crystal phase.

To limit the number of retained sites, use `sites:2` or an inclusive range
such as `sites:2..6`. Enter positive decimal counts up to four digits with
no leading zero. A reversed or malformed range returns no rows. This counts
sites in the stored cell before symmetry reduction. The same tokens work in
the SDK and serialized request text. Choose a formula or method alongside
one search token to narrow the list. A listed file still needs admission.

To start with an indexed file, enter `file:23102750` in the retained
search field. Provide the entire file number. The search reads the local
index and leaves the selection to you. To find structures that include
both titanium and oxygen, enter `elements:Ti O`. The search reads site
species, so a search for C as an element excludes Ca-only sites. Repeated
symbols count once. Combine this search with the formula selector and
the electronic method filter. Clearing the field restores the records
allowed by the other filters. The full catalogue retains its denominator.

Use the same search from the native SDK or the serialized agent by passing
this request to `inspectRetainedElectronicCandidates` or as the sole argument
to `catalogue.electronic-candidates`.

```json
{ "operation": "search", "text": "elements:Ti O", "availability": "listed", "formula": "" }
```

Supply all four keys. Use `all`, `listed` or `absent` for filename coverage.
An empty formula allows every formula. Otherwise copy the exact label from
the catalogue. Both text and formula accept up to 64 characters. Clear the
text to keep just the other filters. The search response uses
`retained-electronic-search@1` and preserves source order. Compare
`catalogueSize` with `coverage.retained` to distinguish total and selected
records. For this example the selection contains one indexed TiO2 record
out of 28 structures. The archive and model counts stay at zero.

For a selected candidate, choose **Inspect source cell and sites** to inspect
the retained source cell and site order. The comparison control checks an
independently obtained candidate cell against that exact record; it does not
open or obtain the candidate archive. The following native SDK call
reproduces the hosted positive identity control by passing the retained cell
back as its own comparison input. It is a request-shape example, not evidence
that the archive was inspected:

```js
import { inspectRetainedStructure } from './packages/sdk/src/retained-structure-native.mjs';
import { inspectRetainedElectronicEligibility } from './packages/sdk/src/retained-electronic-eligibility-native.mjs';

const listed = await inspectRetainedStructure({ operation: 'list' });
const row = listed.structures.find(x => x.structureId.endsWith(':JVASP-1002:structure'));
if (!row) throw new Error('JVASP-1002 is unavailable');
const selected = await inspectRetainedStructure({ operation: 'inspect', structureId: row.structureId });
const source = selected.structure;
const externalCell = {
  structureId: source.id,
  sourceRecord: source.provenance.sources[0].originalRecord,
  periodic: source.periodic,
  lattice: source.lattice,
  sites: source.sites.map(site => ({ element: site.species[0].element, fractional: site.fractional }))
};
const report = await inspectRetainedElectronicEligibility({
  structureId: source.id,
  structureSHA256: selected.structureSHA256,
  pack: selected.pack,
  candidateFileId: 23102750,
  sourceArticle: 12473168,
  externalCell,
  electronicInputs: {}
});
console.log(report.decision, report.modelAdmissionCount, report.progress);
```

This mirrors the `source-bound-electronic-eligibility-and-negative-controls`
case in the [hosted native SDK and serialized-agent run](https://github.com/wowo515151/crystal-developer/actions/runs/51673979973),
source `01a9b14d6ab0570f457a10ae90ea8ce53b17471b`. The expected empty-input
result is `prerequisites-incomplete`, with a matched method-first selection
and unique site correspondence, at least five missing prerequisites, and
`modelAdmissionCount: 0`. Passing the source cell back as `externalCell`
proves only that this geometry matches the retained record. It does not prove
that an unopened archive contains this cell, orbital order, spin convention
or energies.

The serialized agent uses protocol version 1, method
`catalogue.electronic-eligibility`, and the request as its single argument.
Its value must equal the native SDK report. A request with a stale
`structureSHA256` is rejected with `STALE_SELECTION`; malformed or extra
request keys fail validation. The SDK wrapper re-reads the selected structure
and verifies both structure hash and canonical pack identity before evaluating
the prerequisites. It never opens the candidate archive.

The five prerequisites are archive identity and digest, orbital site order,
energy and spin conventions, a weighted k-point grid, and rights evidence.
For `electronicInputs.orbitalOrder.siteIds`, use each retained site ID exactly
once and supply the evidence for that order. A permutation can pass this
check only after the external cell and its sites match the selection. Matching
the number of sites alone is insufficient. A site list does not identify the
orbitals on each site.

Version 1 checks the following exact fields, in any key order. A missing
claim remains missing. An unexpected field makes the supplied claim
incompatible, including validation flags and alternative weights.

| Claim | Fields |
| --- | --- |
| archive | fileId, sourceArticle, bytes, sha256 |
| orbitalOrder | siteIds, evidence |
| energySpin | energyUnit, energyZero, spinConvention, evidence |
| grid | definition, points, evidence |
| each grid point | fractional, weight |
| rights | license, evidence |

For silicon JVASP-1002, compare article 12473168, file 23102750 and
1,670,211 bytes. The inspector names every conflicting field in the
archive claim. The index records an MD5 fingerprint. A 64-character
lowercase hexadecimal SHA-256 string passes the format check only.
Leave the archive claim absent if independent evidence is unavailable.
The workbench displays the archive and rights findings alongside the
orbital, energy and grid checks. Edits clear the previous report.

Version 1 requires the exact label `eV` for `energySpin.energyUnit`. Earlier
callers accepted arbitrary nonempty strings. Keep the original claim if it
uses another unit. Relabeling a number changes its meaning. This gate makes
no conversion and supplies no reference or spin convention. A complete
declaration remains unverified and admits no model.

Keep supplemental evidence separately until a versioned contract defines
its meaning. Reinspect the original draft without overwriting its source.
Existing sealed reports retain their original meaning. No flag can admit a model.

This example shows the shape of `electronicInputs.grid`. The
[native request limit](../apps/headless/src/retained-electronic-eligibility.ts)
applies to the entire selection, external cell and claims together (32,768
bytes, depth 12 and 2,400 nodes). Supply a bounded declaration that fits
those limits. Preserve the full mesh separately for independent review.

```json
{
  "definition": "explicit-weighted-kpoints",
  "points": [
    { "fractional": [0, 0, 0], "weight": 0.25 },
    { "fractional": [-0.5, 0, 0], "weight": 0.75 }
  ],
  "evidence": "Authored input example only"
}
```

Use distinct finite fractional triples in `[-0.5, 0.5)` with positive
finite weights summing to 1 within `1e-8`. Replacing the second triple with
`[-0, 0, 0]` repeats the first point and makes the grid incompatible even
though the weights still sum to one. If the source supports combining
weights, submit one record for that coordinate with its combined weight.
The checker uses exact numeric equality. It keeps `[1e-12, 0, 0]` distinct
from the origin and rejects the upper endpoint `[0.5, 0, 0]`.

The [hosted prerequisite cases](../tests/retained-reciprocal-plane/cases.mjs)
cover this distinction through both the native and agent callers in
[run 51772182669](https://github.com/wowo515151/crystal-developer/actions/runs/51772182669).
These checks leave the mesh source, symmetry reduction, convergence,
band compatibility, velocities and transport suitability unverified.

Even if all five fields are supplied in the expected shape, they are claims:
the report says `claims-ready-for-independent-review`, marks them
`unverified`, and still admits zero models. The CC BY 4.0 label in the source
index is not verification of embedded archive notices or permission to
redistribute the file. Filename metadata, archive metadata, and actual orbital
or band data are distinct evidence. No orbital model, integration grid,
transport result or physical property is qualified by this check.

In the owned-workbench, the candidate panel states the filename-only and
zero-admission limits. **Inspect source cell and sites** opens the retained
reference. **Compare cell and site order** compares the supplied cell against
that selected record; editing the cell or changing the selected structure
clears the previous comparison and eligibility display. The hosted workbench
readback at the same revision recorded `stale: true`, cleared state after
selection change, and kept import and execution false. This is stale-result
suppression, not a solver cancellation or electronic-data validation.

For negative controls, the hosted case rejects a different file ID, an
unsupported grid, bad normalized weights, duplicate external sites, and a
different same-formula cell. JVASP-104 and JVASP-5 have the same formula and
site count but distinct retained source IDs; the checker does not fall back
between them. The agent's wrong-hash request returns `STALE_SELECTION`.
These checks guard identity and request handling. They do not turn candidate
metadata into verified electronic data.
