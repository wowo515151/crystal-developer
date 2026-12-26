# Review supplied Materials Cloud product declarations

Use the opt-in [Node SDK](../packages/sdk/src/materials-cloud-product-inventory.mjs)
to ask a narrow question. Does one declared calculation have its own
Hamiltonian and position matrix for the selected structure, and which
individual grid declarations accompany it? The reader accepts first-party
normalized metadata only. It neither implements a vendor endpoint nor assigns
product meanings to a filename, formula, index label, workflow name or URL.

## Bind a workbench selection

Use `inspectSelectedMaterialsCloudProducts(selected, request, signal)` when a
trusted host already holds a verified retained selection. The workbench checks
the live structure and pack against the declaration. It also compares site
count, periodic axes and each supplied cell component, including ordered
site IDs, elements and fractional coordinates. Keep complete site IDs up to
160 characters. Only a single fully occupied species per site is supported.
A missing reference cell leaves the comparison unresolved. The declaration
reader below is useful for independent inspection without a live host.

## Select before comparing

Call `inspectMaterialsCloudProducts({selection,candidates,retain,purpose},signal)`.
The wire equivalent is `dispatchMaterialsCloudProductsAgent(text,signal)` with
the same request as a single argument.

```js
const request = { selection, candidates, retain: 8, purpose: 'local-review' };
const result = await inspectMaterialsCloudProducts(request);
const reply = JSON.parse(await dispatchMaterialsCloudProductsAgent(JSON.stringify({
  protocolVersion: 1, requestId: 'independent-review',
  method: 'catalogue.materials-cloud-products', arguments: [request]
})));
```

Bind an exact retained structure before reviewing any supplied products.
The selection carries `structureId`, `structureSHA256`,
`pack:{id,version,manifestSHA256}`, `methodId`, ordered `basisSHA256`,
`providerId:'materials-cloud'`, `recordId`, `recordSHA256`, `workflowUUID`
and `reference`. The record digest identifies the inspected source record,
not a member file. Require canonical lower-case, nonzero UUIDs.
A parent workflow UUID cannot stand in for a calculation UUID.

The reference follows the current [PDWF screen](../scripts/pdwf-metadata-screen.mjs).
It specifies phase, formula, site count, periodicity, minimum bands, a cell
and a projection. For each cell include `periodicity`,
`latticeVectorsAngstrom` (the row vectors) and ordered `sites` of
`{id,element,fractional}`. Use `{method,assignments}` for the projection
with an ordered list of `{siteId,orbitals}`. Set absent cell or projection
information to null. A null reference cell also requires a null projection.
The shared screen checks composition and unique site correspondence before
orbital labels and method. The inventory further requires the exact ordered
cell fingerprint. Equivalent wrapping, reordered sites or even a small
coordinate change needs its own independent mapping review.

## File and calculation identities

Each candidate declares these three pieces of evidence.

1. Its own binding with `providerId`, `recordId`, `recordSHA256`,
   `workflowUUID`, `calculationUUID`, `cellSHA256`, `methodId`,
   `basisSHA256`, `electronicSourceSHA256`, `structureId`,
   `structureSHA256` and `manifestSHA256`. Use
   `await declaredPdwfCellSHA256(cell)` on the ordered direct cell.
   The electronic digest refers to the upstream calculation input.
   A parent-only label uses null for absent child identity or evidence.
   Missing, conflicting or repeated calculation identities block eligibility.
2. Its `metadata` screen row with `id` equal to the parent UUID, a
   `workflow` label, `phase`, `formula`, `siteCount`, `cell`, `projection`
   and `bandCount`. Preserve missing facts as null. All six checks must be
   matched. A catalogued parent is still separate from a calculation member.
3. Its `files` list. Each member repeats every binding field from step 1
   with its own `fileId`, `fileSHA256`, `bytes`, `kind`, `scope`,
   `orbitalIndex` and `rights`. Use a unique member identifier in the
   supplied inventory. Supply a positive integer byte count and independent
   SHA-256 for each member, with null when unknown. All digests are
   lower-case 64-digit hexadecimal. A digest reused for contradictory
   roles prevents either claim. The reader never recomputes file or
   archive digests from content.

Use `scope:'individual'` for an individually identified file.
`scope:'archive'`, `kind:'archive'` and `kind:'unclassified'` cannot supply a
product. A name ending in hr.dat or r.dat does not establish a file role.
Declare `hamiltonian` and `displacement` separately, with the latter meaning
the supplied real-space position matrix. Both need a single unambiguous
member of the same declared calculation, basis and electronic parent.
Never borrow a missing half of the pair from another child.

Preserve the reference order of site assignments as well as each site's
orbital order. Reordering site blocks changes the numbered basis even when
the per-site orbital labels still match. Within one calculation, declaring
the same grid digest at distinct valid indices withholds those grids from
the count. The Hamiltonian and position matrix retain their own checks.

Only a `wannier-grid` with a unique one-based `orbitalIndex` in the supplied
basis can contribute a Wannier grid declaration. Other roles require null
for this index. Keep `total-charge-grid` and `state-grid` distinct.
A total density cannot supply one orbital. A state-labelled grid still
needs independent k, spin, band, frame, amplitude, normalization and
calculation evidence before interpretation. This reader does not resolve
a state, open a grid, qualify a projector, or infer a transport result.

## Review limits

Use `rights:null` for unknown terms or supply
`{licenseId,evidenceSHA256,permittedUses}` for each member separately.
Use `local-review` or `public-redistribution` as the purpose. The permission
claim must explicitly cover that use. A declared file match and a matching
rights claim are independent. Both require separate verification. Neither
a parent licence nor archive metadata supplies member permission.

The review ledger contains original indices, record and calculation
identifiers, row fingerprints, screen outcomes, member blockers and separate
role counts. `independent-review-only` describes supplied declarations
and provides no retrieval, redistribution or execution authority. A
missing optional grid does not create or erase an electronic pair.
A row fingerprint binds compact JSON in input property order. The cell
digest instead uses a fixed positional tuple of the periodicity, row
vectors and each site's ID, element and fractional triple.

Keep at most 32 candidate rows, 32 files per row and 256 files in total
inside a 1 MiB envelope. The `retain` limit of one to 32 keeps the supplied
prefix without reordering. Identity conflicts are detected before truncation
across the whole input. An invalid envelope rejects the call. Unresolved
or mismatching scientific declarations remain visible as row exclusions.
The serialized envelope has a 512 KiB output ceiling.

The [synthetic controls](../tests/materials-cloud-product-inventory.test.mjs)
include isolated hypothetical products with made-up identifiers, rights
labels and hashes for testing only. A separate replay uses eight prior
public table labels from record fnssr-dhs62. The local project evidence
inventory supplies no archive members for those labels. These examples
support zero model admissions and no scientific or legal qualification.
