# Check two reported branches under declared spatial inversion

Section 3 of the December 25 review asks whether supplied velocities agree with derivatives and symmetry.
The [single-state reader](electron-motion-claim-metadata.md) checks the derivative arithmetic and
the projection match at the central point. The [pair reader](../packages/sdk/src/motion-inversion-review.mjs)
also checks which supplied rows account for the six side energies on each branch.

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
Line samples cannot establish bulk coverage. See [periodic transport review](periodic-transport-review.md)
for the separate mesh requirements. No transport coefficient, lifetime, dynamics or material qualification follows.
