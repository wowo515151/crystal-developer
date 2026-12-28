# CAFES standalone field inspection

For application-free selection and the ten-record native cohort, see [native retained-field evaluation](cafes-field-study-native.md#native-retained-field-evaluation).

`apps/web/cafes-field/index.html` mounts an explicit catalogue and field selector.
Loading the catalogue and inspecting a field are separate actions. Changing the
selection or cancelling suppresses late results. The existing stored-QH9
DataViewer evaluator produces a bounded display grid. No solver runs.

## Find a compatible field

After loading the catalogue, choose an exact frame and **RHF MO**. Select
**Browse orbital energies** to read the stored orbital indices, energies in
Hartree and occupations. Pick a row and press **Use selected orbital**.
Check the new index before **Inspect field**. The energy list alone never
evaluates a grid or creates a project observation. Changing the frame,
editing the input or cancelling clears the list. CCSD density has no
orbital picker. Spin labels and an absolute energy reference are unavailable.

The full catalogue build keeps 100 compressed records in 50 files. Report
positions 1 and 51 share a file, as do 2 and 52, through 50 and 100.
Browsing or inspecting a frame requests one same-origin pair, up to 1 MiB.
Both compressed member hashes are checked against the pinned stage report.
Only the selected member is decompressed and its decoded identity checked.
If either member is damaged, both selections in that file are unavailable.
The standalone and two-record fixtures still request individual members.
The default workbench continues to omit the optional data.

Load the catalogue, type an exact stored formula such as `H2O` or a sample
ID fragment such as `frame-000322`, then choose **RHF MO** or **CCSD density**.
To start from an orbital number, leave the search empty, enter the one-based
index and enable **Only samples supporting the chosen field and index**.
Check the full sample and frame ID before inspecting. Several geometries
can have the same formula. The filter uses the two checked metadata files.
Inspection checks the selected data payload separately.

The [hosted browser run](https://github.com/wowo515151/crystal-developer/actions/runs/51568243357)
found 99 of 100 samples eligible for MO 25. Water ends at MO 24.
Switching to density removes the orbital index constraint. Changing the filter
clears the previous observation and disables saving it. The test compared
water MOs 1 and 24 and the acetylene density against native sampling.

## Read the samples

The display shows the full frame ID, source method, basis, grid dimensions
and the values at your chosen indices. A signed orbital amplitude depends
on the phase convention. Density uses electrons per cubic bohr. Expand
**Observation or package JSON** for axes, source hashes and the derived
grid identity. A saved observation is labelled untrusted when read back.
Inspecting an exported package clears the sample table.

The compact same-formula parity evidence keeps the exact signed raw-sample
sum separate from the density integral. The integral uses nested tensor
trapezoids over stride-two coarse nodes (including the terminal index) and
stride-one fine nodes, multiplied by the absolute voxel determinant in
bohr³. Even-sized dimensions therefore have a one-step final coarse interval.
The coarse/fine difference is a convergence indicator only; physical error,
source rights and convergence remain unverified. RHF whole-grid comparison
removes only a global sign and retains relative signs. Occupation is a
separate source property, not inferred from the density integral.

The **Grid index** starts at zero. For dimensions (nx, ny, nz) the stored
order is `(i × ny + j) × nz + k`. The third coordinate changes fastest.
**Position** gives the source frame origin plus the three grid steps weighted
by i, j and k, in angstroms to six decimal places. The sample column retains
its own field units. A point with the same index in another frame can be at
a different position.

The [hosted grid check](https://github.com/wowo515151/crystal-developer/actions/runs/51571703320)
compared indices 0, 1, 36 and 1296 for all seven observations below. It
verified the 28 displayed positions against native grid metadata within
0.000000501 angstrom per component. This tolerance checks rounding.
The [project study](https://github.com/wowo515151/crystal-developer/actions/runs/51571725503)
also verified saved and imported evidence on the same workbench build.

When changing workbench projects, the panel clears generated exports, current
values and saved choices from the previous project. Manually edited package
text remains visible. Inspect it explicitly as an external record. A new
project starts with its own saved list.

## Reproduce a selection

The [six-frame browser comparison](https://github.com/wowo515151/crystal-developer/actions/runs/51570498518)
checked the following selections with grid indices 0 and 1. The browser and
native reader agreed on both samples, source identities and derived CUBE
hashes for every row. Each observation used retained molecular data.

| Formula | Sample and source frame | Field |
| --- | --- | --- |
| H2O | `qm9_000003:frame-000322` | RHF MO 1 and 24 |
| C2H2 | `qm9_000004:frame-000234` | CCSD density |
| CF4 | `qm9_000184:frame-000226` | RHF MO 70 |
| C5H12O | `qm9_000230:frame-000209` | RHF MO 144 |
| C2H2N2O | `qm9_000171:frame-000225` | CCSD density |
| C2H2N2O | `qm9_000172:frame-000248` | CCSD density |

The last two frames have different geometry and grid digests. Filtering
by formula returns four possible records. Select the full frame ID to
reproduce either observation. Browser agreement tests software consistency.
Independent physical accuracy remains unassessed.

## Troubleshoot a retained selection

| Message | What to check |
| --- | --- |
| Access denied | Check the host permissions for that asset. |
| Selected field assets unavailable | Check that the selected compressed payload was provisioned. |
| Host error | Check the host's response and try loading the catalogue again. |
| Integrity check failed | Compare the build's file digest and size with the reviewed stage report. |

The [hosted error checks](https://github.com/wowo515151/crystal-developer/actions/runs/51569667639)
used a private loopback fixture with a withheld file, a 403, a 503 and a
single changed byte. When the index reload failed, stale choices and results
were cleared. A catalogue match can still fail during payload inspection.

The browser adapter resolves `cafes-catalogue-assets/` relative to the build
root, including any site subpath. It expects same-origin `catalogue.json`,
`stage-report.json`, and `payloads/<sample>__<frame>.json.gz`. A host must
provision these reviewed CC BY 4.0 assets separately. The adapter pins the two
indexes and verifies each selected compressed and decoded payload, source
extraction identity and geometry frame. Missing assets are reported as
unavailable. No provider requests, arbitrary URLs, or fallback calculation are
supported. Attribution is Li and Sun, DOI 10.5281/zenodo.23068308. The staged
selection retains one frame per molecule from the first shard.

The standalone browser fixture provisions two payloads and compares their browser and
native observations, including derived CUBE hashes. It also checks cancellation
and an unprovisioned selection. This does not qualify all 100 records, scientific
accuracy, a public deployment, or integration into the owned workbench.

## Offline frame input projection

`projectCafesInputCoverage` in
[`report-cafes-input-coverage.mjs`](../scripts/report-cafes-input-coverage.mjs)
keeps an exact two-frame C2H6O comparison for
`qm9_000014:frame-000270` and `qm9_000015:frame-000254`. It reports only
input identity hashes, exact one-based source occupied/empty RHF indices and
field input-match statuses, plus the stored spin-summed CCSD density identity.
For the full 100-frame cohort it returns counts by occupied, empty and density
input status without emitting other frame IDs. It omits raw coordinates,
orbital or density values, sampled field output, paths, provider records and
rights claims. The `as-stored-source-column` convention does not fix the
arbitrary phase of an RHF orbital.

The projection carries the report's retained source/viewer input-check statuses
and identity hashes. It excludes evaluated field values and does not claim
browser/native field-output parity. The retained hosted parity
workflow still supplies only its original first two fields
(`qm9_000001` RHF MO 1 and `qm9_000002` CCSD density) and has not qualified the
two C2H6O frames or all 100 records. A future hosted comparison needs its own
reviewed exact profile and approval; this offline slice made no browser run or
dispatch.

## Optional owned-workbench catalogue

The owned-workbench builder accepts `{ cafes: 'catalogue' }` to provision the
100 retained compact viewer payloads, both indexes, and the source notice.
The default build remains unprovisioned. `{ cafes: true }` retains the existing
two-payload fixture. Raw samples and the source shard are excluded. The reviewed
catalogue mode adds at most 53 emitted files to the ordinary build budget, with
a 565-file ceiling; ordinary builds retain the 512-file cap. Both modes retain
the 64 MiB total-size limit and the same path, hash, and notice checks.

The hosted catalogue fixture checks the build budget, every payload identity,
the seven browser/native observations listed above, cancellation and failed
asset reads. This covers the retained first-shard selection and does not
establish all-field accuracy, broader dataset coverage, or public deployment.
Li and Sun's CC BY 4.0 attribution and conversion details are in
`cafes-catalogue-assets/NOTICE.md` in catalogue-mode builds.
The dataset notice requests citation of Li and Sun, *Automated Many-Body
Simulations of Strongly Correlated Systems Using a Correlation-Aware Agentic
Framework* (2026), [arXiv:2610.00943](https://doi.org/10.48550/arXiv.2610.00943).
Retain the dataset citation, license link and description of changes when
sharing adapted data. Review the rights of any additional material separately.

## Save a displayed field study

In an opt-in owned-workbench build, open or create a project, load the CAFES
catalogue and inspect a field. Save the displayed observation explicitly to the
active project. Changing the selection or project revision requires a new
inspection. Saved observations retain the selection, source identities,
attribution and sampled values. The source payload and derived CUBE are excluded.

List saved observations to inspect them as untrusted records. Export the active
project package to text and inspect it to verify the retained record without
evaluating a field. The standalone field view remains available without project
storage. Imported records confer no execution authority or scientific accuracy
qualification.

The export contains the native project history and source and input snapshots,
which can include unrelated authored records and private information. Review
the entire package and confirm permission before sharing it. The field record
retains attribution and identity hashes. The field record does not embed the
source payload, derived CUBE or runtime, and the package does not establish dependency
availability, redistribution rights or scientific suitability. Preserve the
dataset notice and citation alongside any shared adapted data.
