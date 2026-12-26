# Which periodic orbital evidence can I inspect?

Use the browser-safe SDK reader in `packages/sdk/src/periodic-orbital-coverage.mjs`.
Pass one selected crystal and a list of electronic candidates to
`inspectPeriodicOrbitalCoverage({ selection, candidates })`. The same reader
backs the JSON method `catalogue.periodic-orbital-coverage`.

A researcher may want the orbital character at a point on a band path,
the contribution over a bulk mesh or a real-space view of one state. The
first two require different sampling evidence. Neither supplies the spatial
amplitudes needed for the third.

## Prepare independent evidence

- Supply a snapshot with `structure`, `structureSHA256`, `pack` and the
  requested `methodId`. Keep the exact selected ID, original source record,
  three periodic axes, site correspondence, lattice, pack ID, version and
  manifest digest. The caller owns verification of the snapshot.
- Include one to 32 candidates in source order. For each provide
  `candidateId`, `externalCell`, `assignments`, `projectionMethodId`,
  `projection` and `sampling`. Retain the original ordered binding from
  `inspectDeclaredBandRows` in the projection. Supply the original
  `spinor-total-fractions@2` draft with exclusive total spinor fractions.
  Preserve complete degeneracy groups and omitted weight. Run the older
  diagonal reader for its own compatible rows.
- Read the projection method and the sampling method separately from their
  source records. Never fill an unknown value with the requested method.
  Record the same electronic file SHA-256, calculation ID, energy reference,
  spin convention and reciprocal coordinates as the projection. Do not
  generate a new binding for a stale result. Method declarations and
  digests remain caller assertions.

The sampling record uses the following shape. The variable names stand
for independent supplied data.

```js
const sampling = {
  methodId, calculationId, fileSHA256, bands, energyUnit: 'eV', energyZero,
  spinRepresentation: 'total-spinor-no-axis',
  wavevectorConvention: 'fractional-reciprocal-3d', grid
};
const input = { selection, candidates: [
  { candidateId, externalCell, assignments, projectionMethodId, projection, sampling }
] };
const report = await inspectPeriodicOrbitalCoverage(input);
const response = JSON.parse(await dispatchPeriodicOrbitalCoverageAgent(JSON.stringify({
  protocolVersion: 1, requestId: 'orbital-window', method: 'catalogue.periodic-orbital-coverage',
  arguments: [input]
})));
```

The owned workbench's periodic coverage panel accepts only a caller-supplied
candidate array. It constructs `selection` from the exact active inspected
structure, its SHA-256 and the retained pack, and uses the shared retained
method identity. The chooser's `orbital-coverage` output routes an exact
record into that existing input. The panel calls this same SDK reader; it has
no second eligibility implementation. Clear removes supplied bytes and the
displayed report. Selection, pack or project-revision changes clear them too.
Cancellation aborts the current request, and the report is discarded if its
identity or supplied bytes changed before hashing completed.

The SDK uses the existing WebCrypto-backed `sha256Text` helper for request
fingerprints so this inspector can run in the browser and native SDK without a
Node-only crypto import. This checks caller assertions only. The browser panel
does not retrieve candidate archives or acquire data.

For a `line-path`, use `{kind:'line-path', points:[k0,k1,...]}` with
fractional reciprocal triples in the half-open interval from −0.5 to 0.5.
Revisited endpoints can repeat but do not create new quadrature states.
A path with invented weights stays excluded. For `periodic-3d-mesh`, use
the existing `{kind:'periodic-3d-mesh', shape:[nx,ny,nz], points}` record.
Each point has `fractionalReciprocal` and a positive `weight`. The shared
validator requires a complete regular periodic product grid with normalized
weights. An irreducible wedge needs a separately reviewed convention.

## Read each output separately

A candidate keeps its input index, ID and request-local content hash. The
reader reports inspected row count, expected pairs, missing and outside
pairs. The first eight missing pairs cite the zero-based sampling point
and the original one-based band ID. Every out-of-window row keeps its
zero-based index in the supplied projection. A null count means the
join could not be checked. It compares exact coordinates and the declared positive band IDs
at every distinct point. It never repairs missing rows or assumes a
complete physical spectrum from a complete declared window.

`sampledProjections` can reach `review-only` for matching declared path or
mesh observations. `weightedWindow` is a legacy field name for complete
weighted-mesh point/band coverage: `review-only` means its declared mesh and
rows are complete, not that an energy interval was selected or integrated.
No window values are calculated. Neither status produces a density of states.
Use the separate spectral
reader for bound pre-binned totals and partials. Real-space inspection
requires independent grid evidence. Motion needs separately validated
velocity or Hamiltonian data. Every report admits zero models.

The batch must satisfy the JSON limits before row inspection. Individual
evidence failures retain their original positions. An invalid common
selection, resource overrun or cancellation can reject the request. Wire
input is bounded to 1 MiB and output to 128 KiB. Candidate hashes bind the
supplied JSON in property order. They neither authenticate an archive nor
validate method accuracy, acquisition rights or redistribution.
