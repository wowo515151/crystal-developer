# Crystal development plan

## Direction

Build an integrated, evidence-led crystal and materials environment that
connects material, phase and structure records to qualified electronic
information, documented synthesis and process routes, photovoltaic (PV) and
thermoelectric (TE) study profiles, and dated cost/performance scenarios through
shared records and provenance. Reuse on-demand retrieval, structure viewing,
browser execution boundaries, scientific contracts, application services and
the economics engine. Carry source, method, units, conditions, identity,
uncertainty and limitations with every result.

The electron-motion milestone is qualified carrier transport in periodic
materials. Static orbitals, density, bands or density of states can inform a
study, but do not meet that milestone. Choose a material, transport observable,
method, operating conditions and independent reference; preserve the material
phase/structure and sample scope. Time-dependent response is a separate later
question requiring its own model and references. Animation alone is not evidence.

The finite DataViewer scope is accepted on dated published-browser evidence.
Warren’s December 13, 2026 decision advanced the integrated roadmap; implementation
is active. Source-only shared-study, documentary process/cost, conditional cost
scenario and transport-source components are retained, but scientific, browser,
compiler and full-goal acceptance remain open. See the bounded reuse matrix in
`docs/crystal-development-reuse.md` before selecting a new integration.

## Reuse and adoption

Use this sequence for external structure data:

1. Extend the saved shared-study view with a read-only lookup from its exact
   active-project catalogue pin. Verify pack/version/manifest, catalogue and
   structure hashes, then render the exact source-computed structure through
   the existing `CrystalView`/`CrystalDisplay`. Preserve source record IDs and
   show physical specimen/product form as unknown. A failed pin must abstain;
   do not substitute a formula match.
2. Separately design and review a DataViewer `structure-record.v1` adapter at
   the R1 catalogue/import boundary. A future source-specific client must
   capture provider response bytes before parsing/normalization when raw-source
   bytes are required. Existing OPTIMADE export contains normalized XYZ, not
   original provider JSON; those source bytes cannot be reconstructed from the
   export. When raw capture is unavailable, retain the loaded representation
   and label its provenance honestly. Bind provider and record IDs, applicable
   rights and retrieval/version context. Keep raw payload, parsed structure,
   parser identity and normalization hash separate. Apply the source rights
   review and authority for that source; unresolved rights or identity remain
   unavailable. Require a reviewed saved-record type and CAS/readback path;
   do not auto-admit into the immutable catalogue or join to a
   phase/property/study on formula alone.

The first step reuses an existing renderer and pinned records; it is not the
Spec’s complete retrieve-on-demand workflow. The second step is the smallest
future bridge that can satisfy the retrieval requirement without bypassing
R1 validation. Both leave measured specimen, product form, property transfer
and scientific qualification open until supported by their own evidence.

Task 1’s periodic transport contract proceeds as a parallel dependency. It
must select one observable, material/phase/structure and sample scope, method,
independent reference, units, conditions, uncertainty, applicability and
resource limits before an exact upstream FOSS solver is considered. Existing
molecular orbital/density routes and periodic band/DOS display are distinct
context sources, not transport solutions. Use the accepted solver inventory as
an index, not approval of every active route. Human `Spec.html` prohibits new
custom solvers; no solver is selected here.

## Existing scientific/economic foundations

Existing bounded contracts include `packages/models/src/domain.ts`,
`packages/solar/src/slme.ts`, `packages/thermoelectric/src/curves.ts`,
`packages/economics/src/evaluate.ts` and
`packages/applications/src/product-form-cost-context.ts`. These do not imply
that planned scientific or device capabilities are qualified. SLME is a
screening limit, not a cell or panel I–V model. PF/ZT derived from compatible
curves are not a TE device output. The saved MgO worksheet records explicit
user assumptions and conditional cases; it does not provide measured accepted
output, grade, product form, full manufacturing cost or financial rankability.

Use established, rights-reviewed FOSS scientific libraries or solvers only
where a bounded method requires them. Review exact version, provenance, license,
browser fit, resource use and independent-reference agreement. No package
acquisition or solver execution follows from this document. A package name,
proposal, synthetic fixture or directory is not scientific support. Keep
source-computed, measured, user-assumed and derived values distinct.

## Stages and completion points

1. **Map and choose.** Reuse the matrix in `docs/crystal-development-reuse.md`.
   Select one periodic material and transport observable; specify method,
   independent reference, units, conditions, uncertainty and resource budget.
   Preserve existing provider deferrals and distinguish dated browser evidence
   from current availability. Finish with reviewed contracts and open questions.
2. **Qualify transport.** Validate one bounded material-specific transport path
   against independent references, with phase/structure and sample scope,
   context, uncertainty, browser/resource and reproducibility evidence. Keep
   unsupported cases explicit. Consider time-dependent response only as a
   separate later milestone.
3. **Connect material and process evidence.** Extend PV/TE studies only when
   targets, phases, units, conditions and applicability are supported. Join
   synthesis routes to process and accepted-product records. Keep measured,
   predicted, derived and scenario values distinct; unknowns are not zero.
4. **Model devices.** For PV, progress from material screening to a qualified
   real-cell/junction current-voltage model, then panel/module assembly, losses,
   thermal behavior and cost. For TE, model legs and geometry with hot/cold
   boundary conditions, contacts, heat flow and electrical load before reporting
   output power or efficiency. Validate each stage independently; do not infer
   device results from absorber SLME or material ZT.
5. **Release bounded workflows.** Date cost/performance assumptions and show
   the modeled boundary. Require hosted reproducibility, browser/resource
   checks, source/license review, visible limits and an independent evidence
   review. Stop when prewritten criteria pass; list unsupported cases.

## Current bounded next sequence

First, the source-level pinned-study inspection path reads one saved shared
study from the active project’s exact real-catalogue pin, revalidates the
project revision and pack/manifest/catalogue/structure bindings, and passes
only that exact source-computed `Structure` DTO to the existing `CrystalView`.
It shows the source record while specimen and physical product form remain
unknown; mismatches abstain without substituting a formula match. Native R1,
TypeScript and browser qualification remain open. This first read-only
increment does not complete Task 0 or on-demand retrieval. Second, design the
separate on-demand DataViewer structure-record adapter, capturing source
response bytes at the bounded client boundary before normalization when
supported; the current OPTIMADE export contains normalized XYZ, not original
provider JSON. Keep any original and normalized representations, hashes,
source rights and IDs separate, and review the native reference/import record
and CAS/readback boundary before implementation. Do not make either increment
a physical specimen/product-form or transport join.

In parallel, specify the single periodic transport observable and independent
reference required by Task 1. Do not select a solver by availability label or
molecular analogy. Task 0 phase/product-form evidence, Task 1 transport
admission, Task 2 route qualification, Task 3 empirical full-cost analysis,
PV/TE device models, browser/compiler qualification and integrated delivery
remain open.
