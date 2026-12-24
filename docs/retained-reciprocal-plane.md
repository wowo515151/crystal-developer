# Retained reciprocal-plane operation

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
Changing the filter clears the previous calculation. Select **All formulas**
and **All structures** to see all 28 records. The plane calculation accepts at most 12 sites.

## Find a candidate electronic model

Choose **Matching filename** in the JARVIS-WTB index to see JVASP-1002,
JVASP-48 and JVASP-5. Select **Si** as well to isolate JVASP-1002.
**No matching filename** shows the other silicon cell. Plane screening
uses the intersection of the two filters. Changing either one clears the table.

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

Paste the object inside `retained` into **Cell JSON to compare locally**
as a format example. For an independent check, substitute the other
cell's actual lattice and sites. Keep the selected structure ID, three
periodic flags, angstrom row vectors and fractional coordinates in the
same origin and basis. Choose **Compare cell and site order**.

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

## Find structures for a plane

1. Load the catalogue. Choose **All formulas** or a single formula.
2. Enter primitive Miller indices such as **0, 1, 0**. Each index must be
   an integer between −20 and 20. The all-zero triple is invalid.
3. Choose **Check matching cells for this plane**. The table gives the
   source ID, site count and eligibility or exclusion reason. Select
   **Show eligible cells only** to narrow the choices.
4. Select a row, check the specific input and choose **Calculate plane**.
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
