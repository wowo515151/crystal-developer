# Workbench orbital source

The owned workbench offers an opt-in stored field view. Load the field
list, select a calculation and quantity, enter up to 32 linear indices, and
inspect explicitly. Changing the selection invalidates the live observation.
Retain saves against the selected project revision. Saved observations and
research-package text are inspected without fetching or executing source data.
Imported JSON cannot authorize a save.

## Available field actions

For a field with bytes in this release, **Available actions for this field**
shows the installed `orbital-source.inspect@1` method. It reads up to 32
user-selected grid samples. For the aluminium density, the view also
subtracts two sampled 4 × 4 grid layers. These observations may be retained
in the current project. A field listed only in the baseline manifest has no
available action in this release; the interface reports the missing bytes
before inspection.

No band-structure, band-weight, orbital-attribution or transport method is
registered for this field view. The aluminium record supplies scalar
electron density and not a per-band projection. Compatible periodic
electronic inputs and separate supported methods are required for those
calculations. Stored scalar orbital fields, if provisioned, remain samples
until a compatible method and its input contract are available.

## Locate density in the aluminium grid

Load the list and select the Materials Cloud aluminium calculation and
**Deposited neutral electron density**. Enter a starting i and j from 0
through 46 and a layer k from 0 through 49. **Prepare 16 indices** fills
the index box with a 4 × 4 patch. Click **Inspect field** to read it.
The final corner starts at i = 46, j = 46, k = 49 and ends at index
124999. Editing an axis removes the old table and disables retention.

For a comparison, enter a different second k and choose **Prepare both
layers (32 indices)**, then **Inspect field**. Each row matches the same
i and j on both layers. The last column subtracts the first sample from
the second in the assumed source units. Reversing the layers reverses
the sign. The two ordered sets of samples are the observation. The
difference is calculated for display only. A manually edited list gets
the comparison only when both halves still describe distinct layers
with matching positions in the same order.

[Hosted Chrome run 51588034372](https://github.com/wowo515151/crystal-developer/actions/runs/51588034372)
checked layers 49 and 17 at i and j from 46 through 49, plus indices 0
and 1. An independent CUBE read verified 34 sample values and positions
and all 16 signed differences. Equal layers were refused during preparation.

Each row gives the zero-based grid position, Cartesian position in Å and
the stored scalar sample. For a grid of Nx × Ny × Nz samples, the linear
offset is `(i * Ny + j) * Nz + k`. The position uses the CUBE origin and
all three grid vectors. Rows follow the entered order. The JSON retains
the unrounded source geometry and scalar values. The display rounds
coordinates to six decimals. No interpolation or additional field is created.

The Materials Cloud record has a 50 × 50 × 50 grid sampled at stride 3
from 150 × 150 × 150. The electron density unit follows an assumed Quantum
ESPRESSO convention. Total charge, orbital composition and carrier velocity
cannot be inferred from these 16 points. The attribution and transformations
in the source record accompany the underlying field.

The [hosted grid check](https://github.com/wowo515151/crystal-developer/actions/runs/51587311843)
read the compressed asset by digest and independently decoded the CUBE
header and body. It matched the 16 boundary rows plus manual indices 0 and
1 at Float32 precision. Cartesian components agreed within 0.00000051 Å.
It also rejected an out-of-bounds patch and cleared stale samples on edit.

The default field list shows entries whose asset paths occur in the
generated release table. **All fields matching reader format rules** also
shows entries whose bytes are absent from this release. These counts
describe only the reader-format filter applied to this one 114,778-byte
pinned baseline manifest. The release currently lists one of its 31
matching field assets. The other 30 are manifest entries without bytes in
this build. The filter does not establish reuse permission, data
provisioning or scientific qualification. Inclusion does not verify an
asset: explicit inspection checks its length, compressed hash and decoded
content.

Selecting a manifest-only field shows that its data is missing from this
release. Choosing **Inspect field** reports the specific release omission
before the inspection operator or any field-data request starts. It leaves
sample rows empty and retention disabled. The **Assets in this workbench
release** filter returns to the locally available aluminium field.
The hosted negative check for this behavior is
[run 51602886279](https://github.com/wowo515151/crystal-developer/actions/runs/51602886279).

The owned build includes the selected reviewed Materials Cloud Al density
field and the pinned baseline manifest. Other fields may be listed by the
manifest but remain unavailable when their files are absent. The owned
workbench server serves the pinned Al field only. A separately reviewed private
host would be needed for approved archived baseline files. Such a host would serve
`/orbital-source-assets/library.json` from
`electronic-pipeline/fixtures/baseline-728871/library.json` and each approved
archived CUBE at `/orbital-source-assets/` followed by its exact manifest
`file` path. Serve gzip files as opaque bytes without HTTP content encoding.
Do not expose directory listings or allow arbitrary paths. NiO remains held.
The host verifies
the pinned manifest and compressed and decoded hashes. Missing files remain
unavailable. Review the upstream geometry rights before provisioning; the
repository license declaration alone does not establish those rights.

The browser records the emitted workbench build identity and reports browser
binary identity unavailable. Stored values are Float32 parser samples with
angstrom coordinates. Source phase, normalization, atom mapping and physical
accuracy remain unqualified. No wavefunction or coefficients are reconstructed.

The hosted qualification serves only the pinned existing manifest and two
water fields on a private loopback host. It exercises the actual workbench
view, browser-owned issuance and IndexedDB. It uses focused DOM keyboard
events and does not qualify public deployment, strict typing or physical data.

Hosted run 50709039344 at c9d9f8a61bc85a6658b308d7a7313efde8c2f838
passed the bounded browser workflow, including durable IndexedDB reopen,
stale-selection and stale-revision rejection, forged-result rejection and inert
package inspection with zero source fetches. The browser records the relevant
emitted operator/inspection closure and separately binds the full build
identity. Browser binary identity remains unavailable. Earlier runs
50707963090 and 50708454148 failed during export. The latter identified a
property-count limit in the package codec; the correction retained that limit.
The result covers the private pinned water fixture and focused DOM keyboard
events, without establishing scientific validity or public deployment.

## Retain and reopen an aluminium layer pair

The owned workbench can save the two ordered sets of 16 samples as one
native orbital observation. In a selected project, choose **Retain
observation in project** after inspecting the two layers. **Inspect saved
observations** reads the record as untrusted evidence. Export the project
research package, inspect its text, then use **Restore as new project** in
the project panel to import it. Restoring requires a separate explicit
click. Open the new project and inspect its saved observation to confirm
the source order and sample count survived.

Hosted Chrome run
[51589550731](https://github.com/wowo515151/crystal-developer/actions/runs/51589550731)
saved the 32 samples for k = 49 then k = 17, inspected the project record,
exported and inspected the package, restored it as a new project, and
reopened the imported record. The 32 indices and sample values retained
their order and record hash. The importer marked the evidence untrusted
and reported no execution or replay. A bounded independent CUBE decode
checked 34 values in the run, including the 16 pointwise layer differences.

The receipt is
`.runtime/cd074-al-layer-project-roundtrip-20261224-v1/receipt.json`.
This checks storage and package continuity for the selected fixture. It
does not qualify density units, normalization, orbital character, electronic
states or transport. The source observation retains its existing no-execution
authority.

## Compare a saved observation with current data

After opening a project, choose **Inspect saved observations**, select the
integrity-checked aluminium density record and choose **Compare with installed
field**. The workbench reads the record's ordered indices from the installed,
hashed field. The table shows saved and current values and checks the dataset,
field, units, compressed source digest, manifest and every scalar sample.
Changing projects or cancelling clears the comparison. The check uses the
current field and browser build and does not reproduce the historical runtime.

Hosted Chrome [run 51597080239](https://github.com/wowo515151/crystal-developer/actions/runs/51597080239)
opened the restored layer pair, matched all 32 saved values at their original
ordered indices, then cancelled a second comparison and checked that its
display cleared. It also independently decoded 34 CUBE samples and checked
the 16 layer differences. The imported observation stayed untrusted and was
not executed. No historical runtime replay was attempted.
