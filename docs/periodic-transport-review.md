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
comparison. In transport mode, paste `{ selected, reports }`; the workbench
binds the active retained structure ID, digest and source record before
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

`metadata-comparable` permits review of supplied Seebeck and conductivity
divided by relaxation time declarations only. Separately assess the
numerical values, convergence thresholds, tensor interpretation and
independent references. Velocity requires a Cartesian derivative check
with reciprocal conventions and crossing handling. Dynamics requires
an initial state and evolution model. Absolute conductivity and mobility
need justified scattering evidence. ZT still needs both electronic and
lattice heat transport on a compatible basis. No solver output or
physical qualification follows from this report.

Serialized input is bounded to 2 MiB and output to 64 KiB. The wire
response contains source labels, digests, counts, reasons and matching
conditions without the full point arrays. The controls in
`tests/periodic-transport-review.test.mjs` use synthetic declarations.
