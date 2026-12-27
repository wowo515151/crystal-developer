# NOMAD MgO public data qualification

The bounded diagnostic first rechecks one previously supported public NOMAD
entry from run 50589536027, then searches the exact reduced formula MgO and
inspects the first distinct entry ID in lexical order from the first page of at
most 20. Each selection is reconfirmed through the SDK and bound to its upload
and exact Graph response. The control and MgO inspection together use at most
seven anonymous read-only POSTs. No retry, redirect, alternate provider, private
scope or raw response publication is permitted. Any failure stops the cohort.
The control proves only that the maintained path still recognizes one prior
supported input. A valid MgO cell is not inferred from its formula. Independent
rights, specimen identity, physical accuracy and execution authority remain
unverified.

NOMAD documents public scope and request fields in its
[API guide](https://docs.nomad-lab.eu/develop/howto/manage/program/api.html)
and [REST reference](https://docs.nomad-lab.eu/develop/reference/api.html).
[FAIR-DI](https://fairmat-nfdi.eu/nomad-lab/services-nomad-lab/nomad-nomad-lab)
describes CC BY 4.0 public data and embargoes. The item declaration is checked
separately. The earlier OPTIMADE structures HTTP 500 remains recorded and held.
The separately established public Entries/Graph operation passed the fixed
Chain E cohort at [run 50589536027](https://github.com/wowo515151/crystal-developer/actions/runs/50589536027).
This workflow uses that maintained public operation directly. It never tries
the OPTIMADE route or compensates for a failed request.

## Interpreting the two MgO screens

The [earlier screen](https://github.com/wowo515151/crystal-developer/actions/runs/51420048999)
reported a combined transport or validation failure. The [instrumented
screen](https://github.com/wowo515151/crystal-developer/actions/runs/51573875308) on `6d71563b` reached
`NORMALIZED_CELL` for the first selection after four HTTP 200 responses. It did
not retain the selected entry or upload identity, Graph field shape, units
state, or lattice presence/null/malformed state. No public subtype can be
reconstructed from that receipt. The check still requires finite three-by-three
lattice vectors, angstrom coordinates and a bounded site count. The screen
stopped immediately and admitted no geometry. Do not attribute the newer
finding to the earlier run.

The [first-party diagnostic fixture](https://github.com/wowo515151/crystal-developer/actions/runs/51574132048)
at `7f63359d` checks two valid authored entries and twelve discrete rejected
responses, including incorrect uploads, stoichiometry and missing geometry.
The reader omits unavailable geometry units from JSON so that absence reaches
the cell check. The source status and rejection are preserved.

The updated qualification at [run 51955560684](https://github.com/wowo515151/crystal-developer/actions/runs/51955560684), commit `51a49539`, verified the retained supported control and used all seven permitted public requests. The first distinct lexical MgO entry was rejected as `LATTICE_UNUSABLE`. The allowlisted diagnostic reports matched entry/upload and formula, normalized positions/species/site count, `coordinateUnits=angstrom`, no valid cell units, an unusable lattice, and dimension types present but not fully 3D. No geometry was admitted. The workflow exited nonzero for that scientific rejection; the run did not fail during source retrieval or transport. The report emitted only SHA-256 identity digests and fixed status labels, with no raw provider IDs, upload IDs or response body. The compact and detailed dimension summaries use the same state classifier: three periodic axes, present but not 3D, or missing/invalid. Independent rights, specimen identity and physical accuracy remain unverified.

## Diagnostic interpretation correction

The 2026-12-26 offline correction keeps the hosted observation above unchanged and was checked only against authored fixtures. For a non-usable cell, diagnostics now distinguish an omitted `lattice_vectors` member, explicit `null`, and a present but unusable vector value. A malformed shape is rejected separately as `LATTICE_MALFORMED` before normalized-cell diagnostics; it is not collapsed into the public run's unusable-cell finding. The supported-control comparison remains the retained two-site record and its expected normalized-data hash.

NOMAD Graph's OPTIMADE object has no separate cell-units member. Its vector lengths follow the OPTIMADE angstrom convention; `geometryUnits` is a normalized display hint and is not raw provider evidence. Diagnostic output therefore says `implicit-angstrom; no separate OPTIMADE unit field`, while retaining the normalized Cartesian coordinate-unit state. This schema interpretation does not reveal extra raw fields from run 51955560684 or change that record's conclusion. No public request was repeated, and no cell is inferred from formula.
