# Electron motion claim metadata check

`inspectElectronMotionClaimMetadata` is an inert first-party metadata helper for comparing three user-supplied descriptions of one isolated band state: a Cartesian energy gradient, a Cartesian velocity, and six energies at symmetric plus/minus offsets on three orthogonal Cartesian reciprocal axes. It performs arithmetic only. It does not calculate bands or infer motion.

## Invocation

```ts
import { inspectElectronMotionClaimMetadata } from '../packages/data/src/electron-motion-claim-metadata.ts';

const report = inspectElectronMotionClaimMetadata(userSuppliedClaim);
if (report.status === 'arithmetic-consistent') {
  // Show as a user-declared arithmetic cross-check only.
} else {
  // Keep the claim withheld and display report.reasons.
}
```

See [electron-motion-claim-metadata.test.mjs](../tests/electron-motion-claim-metadata.test.mjs) for a complete analytic synthetic record, including both reciprocal 2π conventions.

## Selection-bound SDK and agent entry

For a user-selected retained structure, call the optional selection-bound entry from `packages/sdk/src/electron-motion-claim-native.mjs`:

```ts
import { inspectRetainedElectronMotionClaim } from '../packages/sdk/src/electron-motion-claim-native.mjs';

const result = await inspectRetainedElectronMotionClaim({
  structureId,
  structureSHA256,
  pack,
  claim: userSuppliedClaim,
  // Optional. Re-inspected against this exact retained structure and ordered basis.
  projectionInput: { externalCell, assignments, projection }
});
```

The same operation is available through `dispatchElectronMotionClaimAgent` in `packages/sdk/src/electron-motion-claim-agent.mjs` with method `catalogue.inspect-electron-motion-claim`. A projection input is optional. When supplied, it is re-inspected through the existing v1 or v2 supplied-band checker. The integration checks retained structure ID and hash, energy zero, selected band and spin convention, and transforms the inspected fractional k into Cartesian reciprocal coordinates using the retained cell and the explicit 2π convention. V2 also compares the source calculation ID, source-file SHA-256 and evidence note. A v1 report has no source-file hash, so its projection comparison is withheld with that exact reason while the original v1 report remains in `projectionReport`.

The result retains `claim`, `projectionReport` and `projectionMatch` as separate fields. If the optional match fails, the report is still returned for inspection and the overall status is withheld. Band index, k, spin and energy reference are compared where the supplied report contains them; the user state ID remains user-declared. Complete degenerate projection groups are withheld. No branch identity is inferred through crossings or degeneracies.

## Required metadata

The record uses `schema: "electron-motion-claim@1"`. `context` binds all three supplied descriptions to the same structure ID and SHA-256, source ID and SHA-256 with a caller-provided evidence note, crystal-Cartesian reference-frame ID, Cartesian reciprocal center k in Å⁻¹, explicit reciprocal convention, named energy zero, band index, state ID, and spin convention/state. Supported spin declarations are `spinless`/`spinless`, `collinear`/`up` or `down`, and `total-spinor`/`total-spinor-no-axis`. No spin channel is synthesized.

In the owned workbench, the optional **Electron-motion arithmetic check** sits beneath the supplied-band readout. Enter one claim JSON record and choose **Check supplied motion claim**. The accessible table reports declared and finite-difference gradients, their component differences, velocity from the gradient, declared velocity and component differences for x, y and z, with units in each heading. Numeric components appear only when both the arithmetic check and selected v2 projection correspondence match; an internally consistent claim for another band or crystal is withheld without displaying its numeric velocity tensor. Editing the claim, changing the selected supplied row, changing cell/basis declarations, switching the structure or changing the active project clears the displayed check. A malformed optional claim leaves the supplied orbital projection visible. The **Load synthetic v2 example for the selected row** button creates invented plus/minus values and declares them synthetic; the example is not measured or calculated electronic data. It requires a source-hash-bound v2 projection, and a declared degenerate group is withheld by the same checker. V1 can still be inspected independently, but motion matching is withheld because v1 has no source-file hash.

The owned workbench uses one authored view adapter, [electron-motion-inspector.mjs](../apps/web/owned-workbench/electron-motion-inspector.mjs), which calls the shared metadata checker and retained projection correspondence. Its synthetic controls are included in the existing project-free workbench fixture and the existing hosted workbench fixture path. The workbench member manifest adds only the first-party metadata helper and the updated UI members; the reciprocal-plane workflow keeps its existing triggers, permissions and dependency boundaries.

The caller must declare `pathOnly: false`, `degeneracyState: "nondegenerate"`, and `stateContinuity: "isolated-away-from-crossings"` with a nonempty continuity note. These declarations are not independently verified. Path-only inputs, degeneracy, unknown state identity, crossing ambiguity, mismatched source, frame, k, energy zero or spin convention, and unsupported units are withheld.

`gradient` is a three-component Cartesian vector in `eV*angstrom`; `velocity` is a three-component Cartesian vector in `m/s`. Both carry the same `context` and `sourceId`. `axes` contains three unique, normalized, pairwise orthogonal Cartesian direction vectors. Each has a positive step in `angstrom^-1`, bounded by the helper's fixed range. `finiteDifferences` contains exactly one `plus` and one `minus` energy in eV for every axis. Each sample repeats the exact shared context, source ID, axis ID, and its Cartesian k point. The checker verifies each point is the stated center plus or minus the declared step along that axis.

The `reciprocalConvention` is either `includes-2pi` or `excludes-2pi`. With `includes-2pi`, the velocity conversion is

`v [m/s] = gradient [eV·Å] × 10⁻¹⁰ [m/Å] / ħ [eV·s]`.

With `excludes-2pi`, the conversion includes the additional factor `1/(2π)`. The helper uses the CODATA 2022 value `ħ = 6.582119569×10⁻¹⁶ eV·s` ([NIST CODATA 2022](https://physics.nist.gov/cuu/pdf/RevModPhys.97.025002.pdf#page=50)); therefore one eV·Å corresponds to about 151,926.7 m/s when 2π is included. The convention is user-declared and must match the supplied velocity arithmetic.

## Report limits

The helper reconstructs the Cartesian finite-difference gradient from the three central differences and compares it to the declared gradient with a fixed absolute tolerance of 10⁻⁶ eV·Å. It converts the declared gradient and the central-difference gradient to m/s, then compares the first conversion with the declared velocity using a fixed absolute tolerance of 1,000 m/s. Axis normalization, orthogonality, k-point arithmetic and step bounds also use fixed tolerances. No caller-adjustable tolerance or score is returned.

`arithmetic-consistent` means only that the supplied numbers and descriptors agree within those fixed arithmetic tolerances. The report labels its inputs `user-declared` and sets `independentVerification: false`. No electron dynamics, true group-velocity validation, transport, Fermi surface, interpolation, solver result, physical verification, rights decision or material admission follows from this check.
