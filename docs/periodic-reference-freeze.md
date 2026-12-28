# Preregistering the periodic band-reference requests

The opt-in Node SDK entry is `packages/sdk/src/periodic-reference-freeze.mjs`.
It reuses the existing point coverage checker to build a fixed inventory
from the original study. The study defines coordinates and scalar context.
It supplies no qualified electronic point arrays.

## Freeze before opening predictions

Give the SDK the exact UTF-8 text of the unchanged project file
`management/research/cd067-band-edge-holdout-20261224.json`.
The embedded SHA-256 pins its bytes. Save the caller's own protocol and
the returned digest in separately controlled, dated evidence before
reviewing any candidate predictions. Supplying a new digest together with
changed inputs proves no chronology.

```js
const protocol = { manifestText, locks: [], split: null };
const plan = freezeBandReferenceProtocol(protocol);
const request = {
  protocol, expectedFreezeSHA256: independentlyRetainedDigest, observations
};
const ledger = preflightBandReference(request);
```

The initial empty locks expose the three exact structure IDs, geometry
digests and request lists. A populated protocol needs a **new** freeze.
Neither call accepts predictions, an estimated alignment shift or a score.
`bandEvidenceSHA256(value)` pins compact JSON with recursively sorted object
keys, original array order and JSON numbers. It never hashes a filename in
place of the electronic file. Use the independent raw SHA-256 for file bytes.

## Prepare the three original cells together

For a geometry-only handoff, pass the original study text and the exact
retained structures shard to `selectArchivedBandStudy({manifestText, structureText})`.
The serialized operation is `select-archive` with the same two text fields.
Read the shard as UTF-8 from the repository root at

```text
apps/web/public/data-packs/packs/real_v1-219006b53c2f7b748c840adb4fac417f4d003e109f66b36c704f396514a21955/structures/structures_000_bb9b5e88b383c3fc.json
```

The study pins the entire shard. Keep its original bytes and site order.
The three results include the ordered sites with occupancies, lattice rows,
source attribution and per-structure and site-array digests. Compare
`referenceSHA256` with the matching retained cell in the study's
`sourceRecords.path`. That projection uses its listed JSON field order,
including site IDs, elements and unwrapped fractional coordinates. Each structure
carries its own 13 ordered fractional requests. Keep these identities with the
input record before any basis change. A caller supplying a different phase
or reordering the file must obtain a new study registration. Geometry alone
supplies no measured energies, file permissions for electronic models or
independent comparison.

## Select from the retained source at runtime

Use the headless native SDK action instead of copying a structure ID or
geometry digest from a prior listing. Pass the pinned manifest, exact
`materialId` and a caller pin of the reread retained structure bytes:

```js
const retained = await inspectRetainedStructure({ operation: 'inspect', structureId });
const selected = await selectRetainedPeriodicBandReferencePoints({
  manifestText, materialId: 'JVASP-1002',
  expectedStructureSHA256: retained.structureSHA256
});
```

The serialized action is `operation: 'select-retained'`. It resolves the
structure ID from the pinned manifest, rereads that exact record through the
fixed verified retained catalogue, and checks exact source ID, full lattice,
site count and the caller's structure-byte pin. The result returns the actual
`structureSHA256` separately from `frozenGeometrySHA256`, plus all thirteen
ordered request IDs and fractional coordinates. The geometry digest still
binds retained ID, lattice and site count only. Unknown IDs, including the
same-composition JVASP-104 phase, are withheld. This action supplies
coordinate identities only; it does not load electronic files or produce
energies, extrema, a score or model admission.

The native functions and serialized `catalogue.periodic-reference-freeze`
use the same checks. For `dispatchPeriodicBandReferenceAgent(text, signal)`
send protocol version 1, a request ID, this method and an `arguments` array
containing either `{operation:'freeze',protocol}` or
`{operation:'preflight',request}`, `{operation:'select',manifestText,selection}`
or `{operation:'select-retained',manifestText,materialId,expectedStructureSHA256}`.
The UTF-8 limits are 1 MiB in and 128 KiB
out. The response omits state arrays and raw source documents.

## Declare the split and the study

The requested IDs are JVASP-1002 (cubic silicon), JVASP-48 (hexagonal
carbon) and JVASP-5 (tetragonal TiO2). The case-insensitive prefix is
canonicalized. A number with leading zeros, an alias, a formula or a
different record cannot substitute. Each of the three cases keeps all 13
fixed fractional reciprocal triples. A key such as `JVASP-48@0.125,0,0`
is exact. Compare coordinates in the half-open interval [−0.5, 0.5).
No interpolation, nearest matching or automatic symmetry substitution
is permitted. The 13 mp-149 comparator requests stay outside the 39.

`split:null` means unregistered. A declared split has `evidenceSHA256`
and `records`. State each record's `id`, `fileSHA256`, positive integral
`atomCounts` by chemical symbol and `role` of `fit`, `model-selection` or
`tolerance-selection`. Declare the full provenance of an empty split too.
Any selected ID, named excluded alias, matching target file digest, matching
locked canonical payload digest or stoichiometric alias of bulk Si, C or TiO2
withholds the study. The payload digest is the lock's
`payloadSHA256`, calculated from canonical `pointEnergies` and `edgeEvidence`
content. A split record whose `fileSHA256` equals that digest is reported as
`held-out-payload-leak`, even when its declared filename, ID or composition is
different. A target file digest match remains `held-out-identity-leak`.
During preflight, a matching locked observation also exposes its standalone
energy table. A split file matching the canonical array or either single-field
wrapper (`{pointEnergies}` or `{points}`) withholds all 39 requests with
`held-out-energy-table-leak`. The reader checks the original source frame
and the signed retained frame in supplied row order. This check needs the
observation bytes. The earlier freeze alone cannot expose a stripped table.
Reordered tables, new encodings and undisclosed files require separate review.

These checks apply to all three declared split roles. These checks guard
supplied declarations; they do not authenticate an unseen fit corpus.

## Populate each material lock

Supply at most one lock per target. It includes all of the following.

- `materialId`, `structureId` and `geometrySHA256` from the pinned plan.
  The geometry digest binds retained ID, full lattice and site count. The
  separate ordered-site evidence binds the site order and chemistry.
- `fileSHA256`, `rightsSHA256`, `sourceCellSHA256`,
  `transformEvidenceSHA256`, `orderedSitesSHA256`, `bandOrderSHA256`,
  `methodSHA256`, `potentialSHA256`, `precisionEvidenceSHA256`,
  `toleranceEvidenceSHA256` and `payloadSHA256`. Use lowercase SHA-256
  values. Bind the original method record including source version,
  pseudopotential, spin-orbit setup, calculation parameters and rights.
  The last digest is `bandEvidenceSHA256({pointEnergies,edgeEvidence})` over
  the original reference file records in file order, before a map is applied.
- `axes` is a signed permutation of [1,2,3]. For example [2,−1,3] means
  retained fractional reciprocal components [source y,−source x,source z].
  Wrap only the +0.5 boundary created by a sign reversal. A general
  transformation or ambiguous symmetry needs separate review. Do not round
  the data to fit. `sitePermutation` lists one zero-based source index per
  retained site. It must be a bijection. The reader cannot establish the
  correctness of the declared site and coordinate evidence from a hash alone.
- `functional` must be `optB88-vdW`. Also supply `spin`, Boolean `spinOrbit`,
  zero-based inclusive `firstBand` and `lastBand`, `energyReferenceId`,
  `alignment: 'common-source-zero-eV'` and positive `precisionEV`.
  The bounded reader accepts two to 256 bands in one explicitly named
  channel per material. A reference shared across files needs documentary
  support. Cross-provider shifts and test-fitted offsets are unsupported.
- `tolerances` holds `absoluteSignedMeanEV`, `maeEV`, `rmseEV`,
  `maxAbsoluteEV`, `directGapEV`, `indirectGapEV` and
  `edgeLocationFractional`. Declare finite nonnegative values per target
  before evaluation. No default threshold is supplied. The purpose,
  precision and independent basis for each limit belong in the frozen
  evidence.

## Separate coverage from evaluation

The reader accepts the earlier observation format. With a lock also
provide `lockSHA256` from the freeze and a `states` object repeating the
lock's `fileSHA256`, `bandOrderSHA256`, `energyReferenceId`, `firstBand`,
`lastBand`, `methodSHA256`, `sourceCellSHA256`, `spin` and `spinOrbit`,
with `energyUnit: 'eV'`. The exact structure, functional, verified rights
and transform declarations still apply. A band array is ordered from
first to last band. Each row contains `fractionalReciprocal` and
`bandEnergiesEV`. Keep the independently recorded valence maximum and
conduction minimum with point, band index, spin and eV. Include at least two
`searchEvidence` rows in `edgeEvidence`; each row contains a fractional point
and the complete ordered `bandEnergiesEV` vector for the frozen inclusive band
window. Search points must be unique after the frozen signed coordinate map.
They are checked against matching requested vectors, and each declared
extremum must match a search row at its point and band. A scalar extremum alone
is insufficient. If either edge is also sampled, its value must agree with
that state. Within the fixed
spin, band index and energy reference, a sampled energy above the declared
valence maximum or below the declared conduction minimum withholds that
material. The same check applies when the edge lies outside the sampled
grid. It compares the declared values directly. A changed occupancy or
band assignment needs separate review. Extrema cannot be inferred from
the requested grid. Missing edge metadata withholds
the material even when all 13 arrays are present.

`searchEvidence` makes submitted extrema records inspectable; it does not
prove an independent or exhaustive search. The preflight response keeps
`reviewable` coverage separate from `comparisonEligible`, which remains false
with `prediction-records-not-submitted` and
`independent-search-provenance-unverified`. Complete observations, matching
predictions and independently verifiable search provenance are prerequisites
before numerical comparison or score reporting. Reader controls cannot turn
synthetic vectors into a scientific study.

Each request lists every applicable exclusion. The per-material counts
distinguish observed vectors from complete comparable declarations.
`supplied-for-review` requests still need independent method, provenance,
basis, extrema and rights checks. The digest detects changes against a
saved commitment. It is neither an external timestamp nor a signature.
No electronic reference, numerical score, fitted offset, application
acceptance or model admission is generated. The synthetic control values
in `tests/periodic-reference-freeze.test.mjs` exist only to challenge the
reader. They are not observations.

## Inspect paired declarations

Use `compareBandDeclarations` in the same SDK module, or pass
`{operation:'compare-declarations',request}` to the same agent. The
original freeze and preflight calls still take no predictions.

```js
const request = {
  reference: preflightRequest,
  runSHA256: savedRunRecordDigest,
  expectedPredictionsSHA256: savedPredictionArrayDigest,
  predictions
};
const diagnostic = compareBandDeclarations(request);
```

Record the method, model, inputs and evaluation split in the run record.
Retain its SHA-256 and the canonical `bandEvidenceSHA256(predictions)`
separately before review. Each prediction entry has exactly these fields:

* `materialId` and `lockSHA256` from the frozen material, the same
  `runSHA256`, and `fileSHA256` for the prediction file.
* `states` with the lock's `geometrySHA256`, `orderedSitesSHA256`,
  `functional`, `alignment`, `bandOrderSHA256`,
  `energyReferenceId`, `spin`, `spinOrbit`, `firstBand`, `lastBand`,
  plus `energyUnit: 'eV'` and
  `coordinateConvention: 'retained-fractional-includes-2pi'`.
* `points` containing `fractionalReciprocal` and `bandEnergiesEV` in
  the retained coordinates and fixed band order. Only the reference
  receives the signed axis mapping. Leave a missing point out. A duplicate
  prediction or out-of-study point rejects the submission.

Pairing checks the supplied prediction batch, each record and each ordered
energy table against the declared split files and reference pins. Supplying
the same table as a bare array, `{points}` or `{pointEnergies}` triggers the
same check. A matching digest rejects the comparison before any residuals
are returned. Matching energies at one coordinate alone do not establish
reuse. These checks cover declared canonical bytes only.

### Check independently supplied band edges

Optionally include `edgeEvidence` in a prediction before pinning the prediction
array. Supply the same valence maximum, conduction minimum and full search
vectors as in the observation format, in the **retained** frame. Obtain them
from the candidate search. The reader never estimates extrema from the path.

Read `edgeComparison` on that material. Missing or contradictory search rows,
a changed edge band or fewer than 13 paired positions withhold the edge
comparison. The point residuals remain available. A complete comparison
reports the signed candidate minus reference error for the conduction
minimum minus valence maximum, preserving negative overlaps. For each edge
it wraps each fractional coordinate difference across the periodic boundary
and compares the largest absolute component to the frozen fractional limit.
This measures coordinate agreement for a declared representative. Equivalent
valleys may need a separate symmetry review. Search provenance and physical qualification remain open.

### Compare the minimum direct gap

Include `directMinimum` inside each `edgeEvidence` before freezing the reference
payload and pinning predictions. Its value is a fractional reciprocal triple
such as `[0.125, 0.125, 0.125]` identifying a row of that search. Supply the
reference in its original frame and the prediction in the retained frame.
Use the same two band indices and spin as the declared extrema. The reader
subtracts the valence energy from the conduction energy **in that one row**.
It rejects a claimed minimum if another search or requested vector has a
smaller separation on those bands. A contradictory reference withholds that
material. A contradictory candidate withholds its edge comparison.

Read `edgeComparison.directGap` for the two separations, signed error and
frozen direct-gap limit. The representative locations are compared separately
under `locations.directMinimum`. A one-sided declaration withholds the direct
comparison. Omitting both keeps the earlier report shape. A finite search
can contradict a minimum without proving that the global minimum was found.

### Read the residuals

The report keeps all 39 requests. For each paired state it subtracts
the declared reference from the prediction at the exact same position.
It groups signed mean, mean absolute, root mean square and maximum absolute
errors by material and band. The pooled calculation weights each paired
state equally within a shared functional, spin and spin-orbit convention.
Different channels suppress the pooled summary and preserve local rows.
Each material and band also reports requested, paired and withheld counts.
The `complete` flag is true only for all 13 requested points paired. The
material and band summaries compare their descriptive residual statistics
with the frozen `absoluteSignedMeanEV`, `maeEV`, `rmseEV` and
`maxAbsoluteEV` limits, in that order. The first compares
`abs(signedMeanEV)`; the other three compare their named statistics. A true
comparison entry means only that the reported value is within that
already-frozen numeric limit. It does not pass a source, method or
qualification gate. Limit-comparison vectors are
null unless all 13 points pair; partial residual statistics remain
descriptive, while their unpaired positions stay withheld. Empty groups have
null statistics and null limit comparisons. A partial or missing group stays
withheld even when every observed error is zero.
The 39 requests remain the target inventory; the separate 13 mp-149
comparator requests do not become a real baseline.

The serialized action retains its 128 KiB UTF-8 response ceiling. If a
valid descriptive result exceeds that ceiling, it returns `RESOURCE_LIMIT`
without truncating rows or implying an incomplete response was successful.
The direct SDK function may hold larger result arrays, but that does not
change the serialized response contract.

These diagnostics can reveal sign, ordering and scale mistakes before a
study. They grant no model admission and establish no independent validation,
source authenticity, extrema search or application accuracy.
