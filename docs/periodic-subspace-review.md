# Compare a complete declared orbital subspace

Two calculations can list different individual projections for a degenerate
band group. If both use the same physical subspace and the same projection
operators, summing over the entire group removes dependence on the internal
choice of states. These inputs contain fractions only. They cannot prove
the two subspaces are identical or reconstruct the states.

Use the browser-safe SDK entry point `packages/sdk/src/periodic-subspace-review.mjs`.
Supply the independently selected target and exactly two original records.

```js
const input = { selection, records: [left, right] };
const review = await inspectPeriodicSubspaceReview(input);
const reply = JSON.parse(await dispatchPeriodicSubspaceReviewAgent(JSON.stringify({
  protocolVersion: 1, requestId: 'group-check',
  method: 'catalogue.periodic-subspace-review', arguments: [input]
})));
```

The owned workbench's shared periodic-review panel accepts `{ selection,
records }` in subspace mode. It binds the active retained structure, structure
digest and pack; supplied identity fields, when present, must match. The
caller still supplies the phase, reciprocal point, common subspace evidence,
ordered basis and frame claims. The same SDK reader checks both original
records and emits only aggregate group sums. It does not match individual
bands or reconstruct states. Selection changes, edited input or review-mode
changes invalidate the displayed comparison; cancellation is available and
Clear removes the supplied bytes and report.

## Binding the inputs

- Select `structure`, `structureSHA256`, and `pack` (ID, version and manifest
  SHA-256) as in the [periodic coverage guide](periodic-orbital-coverage.md).
  Also declare `methodId`, `phaseId`, `basisSHA256`, `frameSHA256`,
  `subspaceEvidenceSHA256`, `multiplicity`, `energyZero` and `k`.
  The frame digest covers the chosen reciprocal frame and basis orientation.
  The basis digest identifies the ordered projector definition. A common
  evidence digest should refer to an independent declaration identifying
  which complete subspace is being compared across calculations.
- Each record contains exactly `externalCell`, `assignments`, `projection`
  and `evidence`. Supply the original total-spinor v2 draft and its existing
  ordered binding. The shared reader rechecks the source record, lattice,
  sites, species, order, exclusive fractions and completeness within the
  original cell. Regenerating an ordered binding cannot fix a disagreement
  between the two records.
- Each `evidence` contains `fileSHA256`, `calculationId` and `groupId`
  from that calculation, along with its own `phaseId`, `methodId`,
  `basisSHA256`, `frameSHA256` and `subspaceEvidenceSHA256`. Use distinct
  electronic files and calculations. Local group IDs and band numbers can
  differ. Never substitute a filename, formula or energy coincidence for a
  missing common declaration.
- Provide exactly one declared complete group in each record. Each
  `degeneracyGroup` has a local `id`, `complete: true`, the common
  `multiplicity` (2 to 128) and a unique one-based `memberIndex`.
  Use the exact selected fractional reciprocal triple in [−0.5, 0.5)
  and the same eV zero and spinor convention. The entire energy range
  across both groups must fit within 0.000001 eV. An ungrouped state
  within that tolerance of its local group at the same point blocks
  comparison. This conservative filter can exclude other studies.
  It does not establish physical degeneracy.

## Reading the result

Check each record's reasons first. If the declarations are incompatible,
`comparison` is null. Otherwise each ordered orbital carries its site,
index, label, left and right sums and `rightMinusLeft`. `included` and
`omitted` are on a scale of zero to the multiplicity. The omitted amount
is the multiplicity minus the included sum. A two-member example with
included weights 0.75 and 0.50 leaves 0.75 omitted. Redistributing the
same aggregate between members leaves the aggregate comparison unchanged.
The reader uses a fixed addition order for supplied fractions and never
rescales, assigns individual partners or decomposes spin. Decimal input
rounding can still affect a reported difference.

The agent caps the UTF-8 request at 512 KiB and the reply at 128 KiB.
The existing v2 limits apply to each draft. Source notes, cell snapshots
and raw member rows stay out of the reply. Record hashes identify the
supplied JSON in property order. Callers must independently verify the
declared provenance, completeness, basis, rights and physical accuracy.
The [synthetic controls](../tests/periodic-subspace-review.test.mjs)
check declarations and arithmetic only. No solver, state reconstruction,
orbital animation or model qualification is performed.
