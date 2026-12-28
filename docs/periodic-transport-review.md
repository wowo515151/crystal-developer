# Reviewing successive periodic transport declarations

Use the browser-safe SDK module `packages/sdk/src/periodic-transport-review.mjs`
when two or more supplied reports claim to measure the same electronic
study on successively finer meshes. The first step is to check whether
the declarations support comparison. A compatible grid alone says nothing
about convergence of a tensor value.

```js
import { inspectPeriodicTransportReview, dispatchPeriodicTransportReviewAgent }
  from '../packages/sdk/src/periodic-transport-review.mjs';

const input = { selected, reports };
const report = await inspectPeriodicTransportReview(input);
const response = JSON.parse(await dispatchPeriodicTransportReviewAgent(JSON.stringify({
  protocolVersion: 1, requestId: 'mesh-review', method: 'catalogue.periodic-transport-review',
  arguments: [input]
})));
```

The owned workbench shares one supplied-review intake across projection
coverage, successive transport declarations and complete degenerate-subspace
comparison. In transport mode, paste `{ selected, reports }` for metadata
coverage or add the optional `numericalReview` object for the three-mesh
series and held-out comparison. The workbench binds the active retained
structure ID, digest and source record before
calling this same reader. It never derives the caller's phase, parent
electronic digest, mapping, frame, temperature, carrier setting or tensor
component. Each record and adjacent pair keeps its own status and reasons.
Line-path sampling is not bulk transport evidence, and time evolution remains
a separate withheld question. Editing input, changing review type or changing
the active selection invalidates the previous display. Cancellation is
available; Clear removes the supplied bytes and report.

## Declare the target before reviewing candidate reports

Use a separate request per structure, phase, tensor component and physical
condition. Supply the following exact keys in `selected`. Preserve the
independent declaration from each report in its own `binding`. Copying the
target into an incomplete record would defeat the identity check.

| Fields | How they bind the comparison |
| --- | --- |
| `structureId`, `structureSHA256`, `phaseId`, `sourceRecord` | One selected crystal version and phase. A formula is insufficient. |
| `electronicSourceSHA256`, `referenceId`, `siteMappingId`, `calculationMethodId` | Common parent electronic input, comparison reference, site map and method. Keep the parent digest distinct from per-report digests. |
| `spinRepresentation` | `scalar-double-degeneracy` uses one stored channel with declared double degeneracy. `collinear-up-down` uses two. `total-spinor-no-axis` uses one combined channel and makes no spin-axis claim. |
| `tensorFrame`, `basisSHA256`, `component` | Use `crystal-cartesian` or `laboratory-cartesian` and the digest of the ordered Cartesian basis definition. Give the ordered two-axis component, such as `xy`. It differs from `yx`. |
| `energyReferenceId`, `relaxationModelId`, `meshFamily` | Declare the energy origin and constant relaxation convention. Choose `gamma-centred` or `half-step` on all axes. |

Each of one to eight records has exactly `reportId`, `fileSHA256`, `binding`
and `declaration`. Supply distinct report IDs and input-file digests.
A multi-report archive needs a separate verifiable member identity for each
report. Use lowercase 64-character SHA-256 digests and short stable IDs.
Physical meaning, source authenticity and rights are caller responsibilities.
A digest of the supplied JSON records its input key order and cannot prove
authenticity.

## Record the comparison criteria before opening values

Use the SDK to prepare a freeze from the ordered file digests and the
selected context. This step takes no measured values. Keep a copy in an
independently dated record before inspecting either series.

```js
import { freezeTransportTolerances } from '../packages/sdk/src/periodic-transport-review.mjs';
const freeze = await freezeTransportTolerances({
  freezeId, holdoutReportId, holdoutFileSHA256, binding: selected,
  inputFileSHA256s: reports.map(report => report.fileSHA256),
  committedUTC: new Date().toISOString(), conditions, tolerances
});
```

Supply the same `conditions` on the independent holdout. Set
`schema` to `transport-conditions@1`. Copy the grid declaration fields
except `grid`, `structureId`, `referenceId`, `siteMappingId` and
`calculationMethodId`. The selected binding supplies the tensor component,
basis, spin representation and relaxation model. Each mesh must match these
conditions and each adjacent pair must pass metadata comparison. Older freezes
allow metadata inspection only.

### Check the input files

Supply `numericalReview.sourceTexts` as four original UTF-8 JSON file contents
in report order, with the holdout last. Read the files as text, preserving
bytes and key order. The supported interchange format uses compact JSON
without a BOM or trailing newline. These are the exact top-level layouts:

```js
{schema:'transport-mesh@1', reportId, binding, declaration, values}
{schema:'transport-holdout@1', reportId, binding, conditions, values}
```

Use JSON.stringify on these records when producing the evidence files.
Preserve nested key order in the request. Keep the digest of each file in
its report and in the freeze. The reader hashes each supplied file, then
checks the entire record against the selection, mesh or held-out conditions
and numerical values. Missing files, changed bytes and edited values leave
numerical results withheld. A successful `sourceBytesVerified` check covers
the four interchange files. Source authenticity, rights, separate authorship
and chronology still require independent evidence. The 2 MiB input limit
includes the escaped file contents.

The equivalent agent method is `catalogue.periodic-transport-freeze` with
the same single argument. Keep the returned object intact, including nested
key order. The reader hashes the top-level fields in the order shown above,
using compact UTF-8 JSON. A changed mesh order, duplicate digest, reused
holdout or expired declaration invalidates the comparison. Preserve the
original study alongside any revised criteria and their reason for change.

## Supply the existing grid declaration

Use the existing transport metadata contract from
`packages/data/src/transport-comparison-metadata.ts`. It requires the
structure, site mapping, method and reference IDs, spin channel count,
carrier type, fixed temperature in kelvin and volume in cubic angstroms.
Use a positive carrier density in `cm^-3` with an explicit carrier type,
or a chemical potential in eV relative to the declared origin. Keep
Seebeck in the same declared unit across the series. Use
`conductivity-over-tau`, `S/(m*s)` and `factored-out` under
`constant-relaxation-time`.

A `periodic-3d-mesh` supplies a three-axis shape and all points with
fractional reciprocal coordinates in [−0.5, 0.5) and positive weights
summing to one. Each axis must have at least two regularly spaced
coordinates. The reader also checks the stated origin modulo the mesh
step within 10⁻⁸ of a step. No path conversion, symmetry expansion,
normalization, frame rotation or sorting occurs.

## Interpret the ledger

Read `rows` and `pairs` in their original sequence. A failed middle
record blocks both neighboring comparisons. The series remains withheld
if any pair fails. Equal or falling mesh size, a smaller axis, changed
carrier setting and unsupported absolute conductivity also prevent
acceptance. One report requires a second mesh. A report can pass basic
grid validation while failing the separate source-binding check.

`metadata-comparable` reports declaration coverage only. For numerical
comparison, supply `numericalReview` with a precommitted `freeze` and separate
`series` and `holdout`. `series` has exactly three records in mesh order, each
with the corresponding mesh `reportId` and `values` (`seebeck` and
`conductivityOverTau`). Numerical values remain a separate layer, so metadata
coverage does not depend on their presence. The freeze contains `freezeId`,
`holdoutReportId`, the exact `holdoutFileSHA256`, canonical UTC `committedUTC`,
the exact selected `binding` and ordered mesh `inputFileSHA256s`, per-property
finite absolute and relative tolerances (relative fraction below one), and a SHA-256
over the freeze object before adding `freezeSHA256`. The holdout binds the same
selected fields and carries its own report ID, file digest and numeric values.
Its identity and digest must be disjoint from every mesh report. The reader
checks the freeze digest, age, exact binding, independent record identity,
three valid weighted meshes and strictly increasing mesh density. Both the
adjacent refinement deltas and final-to-holdout error must meet the
precommitted tolerances for each property; every step is reported separately.
When both compared magnitudes are no larger than
the absolute tolerance, that absolute tolerance governs the comparison.
Seebeck and conductivity over tau are reported separately. No numerical result
is inferred from metadata alone. A missing or invalid freeze/holdout leaves
the numerical status withheld or not supplied.
The timestamp is caller asserted: its self-hash binds the freeze contents but
does not authenticate when the holdout was opened or establish temporal
independence. The result explicitly keeps `temporalIndependenceVerified` false.

This check establishes only that these supplied values pass their frozen
numerical criteria. It does not authenticate source rights, calculate a
transport value, qualify a physical model, or admit a solver. Velocity requires a Cartesian derivative check
with reciprocal conventions and crossing handling. Dynamics requires
an initial state and evolution model. Absolute conductivity and mobility
need justified scattering evidence. ZT still needs both electronic and
lattice heat transport on a compatible basis. No solver output or
physical qualification follows from this report.

Serialized input is bounded to 2 MiB and output to 64 KiB. The wire
response contains source labels, digests, counts, reasons and matching
conditions without the full point arrays. The controls in
`tests/periodic-transport-review.test.mjs` use synthetic declarations.
