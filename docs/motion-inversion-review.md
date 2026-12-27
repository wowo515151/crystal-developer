# Check two reported branches under declared spatial inversion

Section 3 of the December 25 review asks whether supplied velocities agree with derivatives and symmetry.
The [single-state reader](electron-motion-claim-metadata.md) remains the legacy arithmetic and central
projection check. The [pair reader](../packages/sdk/src/motion-inversion-review.mjs) checks the six
initial side energies and the three-level velocity evidence on each branch against the supplied projection.

Use the local source entry with an existing v2 projected-band report. Keep the structure digest
from the caller's selection. The projection must carry that digest and the same structure ID.
Pass the original real-space vectors in angstrom as rows. The cell pin covers canonical JSON of
`{id:structureId,lattice:{vectors:vectorsAngstrom}}`. The projection pin covers canonical JSON
of `{methodId,frameId,reciprocalConvention,report}`. Both use UTF-8 SHA-256. Compare these
pins with independently retained identities before review. Self-consistent input cannot prove origin.

```js
import { inspectMotionInversionReview, dispatchMotionInversionReviewAgent }
  from '../packages/sdk/src/motion-inversion-review.mjs';
const input = { selected, vectorsAngstrom, projection, branches };
const result = await inspectMotionInversionReview(input, signal);
const reply = JSON.parse(await dispatchMotionInversionReviewAgent(JSON.stringify({
  protocolVersion:1, requestId:'review1', method:'catalogue.motion-inversion-review', arguments:[input]
}), signal));
if (!reply.ok) throw Error(reply.error.code);
```

The [synthetic controls](../tests/motion-inversion-review.test.mjs) show the complete declaration.
Select exactly two distinct states of one band, in caller order. Declare spatial inversion explicitly.
Each binding supplies its own state ID, band index, Cartesian wavevector, central energy, method,
frame, source and cell identity. The arithmetic reader checks units and 2π convention. Use ordered
positive Cartesian x, y, z axes with a common step. Supply all six distinct side samples in eV.
Each branch also supplies `velocityEvidence` with `schema: "refined-band-velocity-evidence@1"`,
the same state/frame/convention context, three ordered Cartesian axes, and three levels of six
energy rows at `h`, `h/2`, and `h/4`. Every sample carries the matched state ID and band index.
All 18 sample points and energies must match unique supplied projection rows. A band/state change
at any step, a crossing, or a point/energy mismatch withholds the branch. The refined reader checks
each signed displacement from the declared centre against the requested step, so floating-point
rounding cannot make a collapsed or distorted stencil appear correctly spaced.

`velocityEvidence.derivative` is a separately identified caller-supplied Cartesian derivative in
`eV*angstrom`, with a basis ID matching the crystal Cartesian frame, source ID and SHA-256 distinct
from the energy source. The same derivative source ID and SHA-256 must appear in the selected input
identity (`derivativeSourceId`, `derivativeSourceSHA256`), which callers should compare with separately
retained source records before review. The reviewer compares the
two adjacent central-gradient pairs with absolute `1e-6 eV*angstrom` plus relative `1e-2`
tolerance. The fine-to-middle change must also be at most the absolute floor plus 75% of the
coarse-to-middle change. This allows exact linear evidence and requires shrinking disagreement;
the h/4 derivative must then match the separately declared derivative within absolute
`1e-6 eV*angstrom` plus relative `1e-3`. Its converted velocity must match the declared `m/s`
vector within absolute `100 m/s` plus relative `1e-2` tolerance. These are declared identities and values; distinct strings and hashes
do not establish independent origin. `independentProvenanceEstablished` is always false. The hbar
constant and convention must agree; `includes-2pi` omits an extra factor and `excludes-2pi` applies
`1/(2π)`. Near-zero components use the absolute tolerance floor. Non-finite numbers, stale pins and
unresolved projection ties are rejected.
Look up failures by branch index and sample ordinal. Missing, duplicated or degenerate rows withhold
the comparison. A second band at the same fractional k with exactly the same reported energy
also withholds the affected centre or side sample, even without a group label. The reason
`projection-energy-tie-unresolved` covers both a physical degeneracy and a possible tie from rounding.
Distinct printed values alone cannot establish isolation near a crossing. Invalid packet shape or stale pins reject the whole call.

The central and mirrored side energies must match exactly as reported. Opposite declared velocity
components must sum to within 1,000 m/s. This is a consistency tolerance, separate from measurement
uncertainty. A supplied row can share the same upstream error as a derivative. The method checks
the user's inversion hypothesis without establishing the symmetry or tracing a band through a crossing.
Spinor totals carry no spin direction or orbital phase. Band numbers cannot establish time reversal.
In the owned workbench, open **Compare supplied k and −k branches** beneath the projected-band
readout. The pair JSON now includes `derivativeSourceId` and `derivativeSourceSHA256` alongside the
two branches, frame, method, convention and inversion declaration. Each branch includes its
`velocityEvidence` object. The panel binds both identities to the current selected cell and v2
projection, checks every base and refinement row, and clears stale output when the input or selection
changes. It displays consistency and matched-row status for the supplied evidence; it does not
establish independent provenance or predict/qualify physical velocity. The separate
**Electron-motion arithmetic check** remains the one-state legacy path.

The SDK review is available to applications through `inspectMotionInversionReview(input, signal)` and to agents through
`dispatchMotionInversionReviewAgent` with method `catalogue.motion-inversion-review`; its structured
result is withheld unless both branches and every refinement row pass. Line samples
cannot establish bulk coverage. See [periodic transport review](periodic-transport-review.md)
for the separate mesh requirements. No transport coefficient, lifetime, dynamics or material qualification follows.
