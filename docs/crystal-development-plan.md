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

1. **Pinned study inspection.** Resolve a saved study only from the active project's exact catalogue pin. Verify pack/version/manifest, catalogue and structure hashes, then render that source-computed structure through the existing `CrystalView`; specimen and product form remain unknown.
2. **Provider-specific NOMAD project reference (source-level).** The project panel uses the existing NOMAD OPTIMADE client for a user-triggered exact formula/entry-ID search. Loading a selected result explicitly queries one public Entry, checks the selected identity and formula where available, then retrieves its matching Graph geometry; it does not depend on an OPTIMADE error. The same generic DataViewer OPTIMADE `.search()` and `.load()` behavior, including the existing narrowly gated 5xx fallback, remains unchanged. Geometry is shown transiently and retention is offered only when the matching source-declared CC BY 4.0 checks pass, then uses project-CAS save and validated reopen. It does not read or import the DataViewer `crystal-developer.structure-record.v1` file-export envelope; generic envelope import remains unsupported. Original provider response bytes are not retained or reconstructed. The saved record keeps normalized XYZ, source record identity/URL and relevant metadata; standard integer `dimension_types` are preserved, missing/null/malformed values remain unknown as appropriate, and a usable cell does not prove periodicity. Formula is not a phase/specimen/property/process/product-form join.
3. **Generic DataViewer adapter (future).** Separately review a generic `structure-record.v1` bridge at the R1 catalogue/import boundary. A source-specific fetch must capture original response bytes before normalization when they are required. Keep source and normalized representations, identities, rights, parser/version and hashes separate, and use a reviewed saved-record type with R1 CAS/readback. Do not add exports to the immutable catalogue or join them to phase/property/study on formula alone.

The NOMAD panel is one provider-specific source-level path, not a complete DataViewer importer or full retrieve-on-demand qualification. Native R1, TypeScript, React/browser, live-provider and scientific behavior remain unqualified. It does not complete Task 0 or the integrated goal.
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

The saved Batch II fraction-II route can carry a separate, attributed phase/form observation: the cited synthesis paper reports periclase-only XRD for MgO-T at 673 K and above, including MgO-873, and describes MgO grains and representative powder. This is source-series evidence, not an identity join to the computed JVASP-116 structure or a specific physical specimen. The reported 9.9 nm value is an XRD crystallite dimension; 0.16–0.40 mm refers to the Mg(OH)₂ precursor, not final MgO particle size. Final particle-size distribution, accepted cut/grade, recovered/accepted mass, density/porosity specification and exact specimen remain unknown, so this observation supplies neither measured yield nor empirical full cost. Native R1 persistence, TypeScript, React/browser behavior and scientific qualification remain open.

An additional attributed documentary route records the 2023 dolomite-to-MgO powder report (DOI 10.2298/JMMB220406005B) under CC BY-SA 4.0. Its source-reported 97.2% recovery ratio is m₂ (MgO mass in synthesized powder) divided by m₁ (MgO mass in dolomite ore); it is not an accepted-output yield because absolute masses are unstated. The saved route chooser can select and save either record, but the existing phase/form observation and cost worksheet remain Batch II-only. For the dolomite route, accepted mass/cut/grade, energy and actual cost remain unknown, and no JVASP-116 or physical-specimen join is made. This source-level documentary addition does not qualify Task 2 route performance, Task 3 empirical full cost or the integrated goal.

The existing process/cost panel now also supports one immutable two-case assumptions comparison whose cases each reference a currently validated saved route ID and digest. It reuses the existing low/base/high scenario arithmetic, requires explicit common currency/date/location, user-assumed equipment allocation and compatible declared output basis for distinct routes, and never attaches a Batch II worksheet to the dolomite route. Saved totals and accepted-output cost remain null and financially rankable remains false. Actual prices/quotes, accepted mass/grade, energy, capital treatment and empirical uncertainty are still missing; Task 3 and native R1/compiler/React/browser qualification remain open.

The same route-comparison flow can now save one current-project EIA industrial electricity-price source record: 8.51 cents/kWh for the U.S. industrial average in calendar 2025 (Electric Power Annual Table 2.7, released 2026-10-21). A per-case opt-in binds that record and the existing route reference, then shows only a conditional energy amount when the user explicitly supplies the 100-cent-to-USD mapping, period/location applicability notes, and positive kWh assumptions. This is a national annual average, not a tariff, supplier quote, MgO energy measurement, or uncertainty range. Actual manufacturing totals, accepted-output cost and financial ranking stay null/false; Task 3 and native R1/compiler/React/browser qualification remain open. EIA attribution and scope are retained in the saved record.

A separate project-bound Fisher Scientific U.S. catalogue observation is now retained for magnesium hydroxide (CAS 1309-42-8): the 250 g listing displays 163.20 USD each; the page title says 99.1% while its description says 99%(KT), with purity basis unresolved. The listing is mutable, undated for price effectiveness, and its biochemical feed suitability, availability, taxes, delivery and uncertainty are not established. A route-bound case may explicitly declare that this listing applies to its hypothetical purchase date/location/product context and enter low/base/high whole-pack counts; the resulting USD pack outlay is shown separately from all cost-category sums. It is not joined to either route as supplier compatibility, required feed mass, yield or accepted output. No route cost total, per-accepted-output cost or ranking is derived; Task 3 remains open. Only the minimal attributed factual subset and source links are retained, without claiming a blanket reuse license. Native R1/compiler/React/browser and scientific process qualification remain open.


One separate documentary data record retains the selected Sandia PV-IV-EL RefIV CSV for anonymized mono-Si module codes 3903/35/1, tied to `Mod_ID=3903` and the exact 2018 `RefIVPath`. This is a measured source trace, not a model output or validation fixture. The dataset-level STC context is 1000 W/m² and module equilibration at 25 °C; raw `V`/`I` units, exact trace-specific temperature/time-zone, pointwise uncertainty and tolerance remain unknown. The later 2020 IV measurements and scalar values are not reassigned to the 2018 reference trace. The source page's count of 613 and parsed metadata count of 616 remain discrepant. See the [attribution/limits record](reference-data/sandia-pv-iv-el/mod3903-reference.json) and [raw trace](reference-data/sandia-pv-iv-el/mod3903-refiv.csv). This data record does not supply a cell-junction or module circuit model, and is not a measured-curve comparison. Absorber SLME remains screening only; Task 4 cell physics, Task 5 module topology/output, source/model matching, runtime, and scientific validation remain open.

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

The pinned-study inspection path reads one saved study from the active project’s
exact real-catalogue pin, revalidates project revision and pack/manifest/catalogue/structure
bindings, and passes only that source-computed `Structure` DTO to `CrystalView`.
Specimen and physical product form remain unknown; mismatches abstain without
a formula substitute.

At source level, the project also has one provider-specific NOMAD reference
path: a user searches by exact formula or entry ID, explicitly selects a result,
then loads a normalized geometry preview. The panel consumes the actual record
returned by the existing NOMAD client, not the DataViewer
`crystal-developer.structure-record.v1` file-export envelope; generic envelope
import into R1 remains unsupported. A retained record requires the bounded
public-entry and identity-bound Graph path with matching source-declared
CC BY 4.0 fields, and is saved through active-project CAS then validated on
reopen. Its normalized XYZ is retained without original provider response
bytes or a raw-body hash. Source formula does not establish phase or specimen;
missing/null/malformed dimension declarations remain unknown, and a cell does
not establish periodic boundary conditions. The record is not joined to the
pinned study, phase, property, process or device.

This is one source-level provider flow, not a complete DataViewer importer or
full retrieve-on-demand qualification. Native R1, TypeScript, React/browser,
live-provider and scientific behavior remain open. The general DataViewer
adapter still needs its own reviewed saved-record and R1 import/CAS boundary.
Neither structure path completes Task 0 or the integrated goal.
In parallel, specify the single periodic transport observable and independent
reference required by Task 1. Do not select a solver by availability label or
molecular analogy. Task 0 phase/product-form evidence, Task 1 transport
admission, Task 2 route qualification, Task 3 empirical full-cost analysis,
PV/TE device models, browser/compiler qualification and integrated delivery
remain open.

The MgO study panel now has a separate source-level path for importing and reviewing a bounded user-authored single-step Mg(OH)2 → MgO + H2O thermal-treatment model, saving its inputs against the exact current-project documentary route binding, and explicitly rerunning the existing native process/material-flow assessor. The saved model is input-only; assessment output is transient. Nominal conditional amounts require explicit compatible model inputs. No literature quantities or fractions are transferred, and recovered/accepted mass, phase, form, grade, actual process feasibility, and cost remain unknown unless independently supplied and validated. This is a scoped integration increment, not whole-route reproduction, native R1/compiler/browser/scientific qualification, Task 2 completion, or full-goal completion.
