# Explicit NOMAD data commands

Import `searchNomadPeriodicData` and `inspectNomadPeriodicData` from
`packages/sdk/src/nomad-periodic-data.mjs`. Supply either `{ formula: 'ZnO' }`
or `{ id: '<exact public entry ID>' }`. Formula lookup uses NOMAD reduced-formula
matching. Select an ID explicitly from the returned results and call
`inspectNomadPeriodicData({ query, id })`. Inspection repeats the query and
confirms the selected entry and upload through the existing public Entries and
Graph client. Results can change between calls. There is no automatic selection
or alternate provider.

`packages/sdk/src/nomad-data-agent.mjs` exports `dispatchNomadDataAgent` for a
JSON command envelope with `protocolVersion`, `requestId`, `method` and
`arguments`. The methods are `nomad.data.search` and `nomad.data.inspect`.

```json
{"protocolVersion":1,"requestId":"search-1","method":"nomad.data.search","arguments":[{"formula":"ZnO"}]}
```

For inspection use `arguments: [{ query: { formula: 'ZnO' }, id: chosenId }]`
with the returned ID. Both interfaces accept a cancellation signal. A trusted
transport can supply `fetchImpl` for authored-response checks. The result keeps
the provider identity, source URL, normalized XYZ, cell, dimensions, units,
retrieval metadata and source-declared license. The SHA-256 covers UTF-8
normalized XYZ, not the original provider response. Inspect the eligibility
reasons even when the command succeeds. Rights are unverified independently.
No project, retention, solver, replay or hold authority is granted.

When an OPTIMADE response includes `fractional_site_positions`, the adapter
also carries a bounded source-geometry binding in record metadata. It keeps the
ordered site/species mapping, parsed Cartesian and fractional arrays when both
are supplied, cell vectors, periodic-axis declaration, angstrom units, the
unsupplied origin status and the XYZ display transform. A retained reference's
record digest binds this metadata. If the binding exceeds its 48 KiB capture
bound, metadata records the omission instead of a partial coordinate array.
Existing requests do not require this optional field from providers.

The binding records finite JavaScript numbers after JSON parsing; it does not
retain original decimal tokens or response bytes. If both coordinate bases are
present, Cartesian values must agree with the fractional-to-Cartesian
transform within `1e-6 Å + 1e-10 × max(abs(component))` as an intake
consistency check only; contradictory or malformed optional data is rejected.
Source site order and coordinate images are preserved; no periodic wrapping or
translation equivalence is inferred. The origin is unspecified by the retained
attributes, so this binding does not establish origin-sensitive alignment or
periodic translation equivalence. It is an internal consistency record, not
provider authentication, rights, or scientific qualification.
Older normalized-XYZ-only records remain readable and are explicitly reported
as having unqualified source basis and parsed precision.

For an exact entry with a confirmed identity but unavailable lattice,
the native command throws `NomadPeriodicCellError`. The agent retains
`VALIDATION_FAILED` with a bounded `error.reason` field.

| Reason | Meaning |
| --- | --- |
| `LATTICE_OMITTED` | The entry supplied no lattice member. |
| `LATTICE_NULL` | The member was explicitly null. |
| `LATTICE_UNUSABLE` | The supplied cell could not establish usable vectors. |

None of these results returns a structure. Keep the reason with the
selection and choose another explicit entry. Cell validity alone cannot
establish periodicity, redistribution rights or eligibility for a solver.
