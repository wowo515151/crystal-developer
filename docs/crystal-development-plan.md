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

The finite DataViewer scope is accepted. Warren’s December 13, 2026 decision
advanced the integrated roadmap; implementation is active. The current
source-only shared-study component adds source-bound material/phase/structure
identity and provenance, saves and reopens the identity-bound record through
the project revision store, and adds a workbench UI path. Six owned fixture
checks pass (6/6). Compiler/typecheck, browser rendering, native catalogue
integration, scientific qualification, external phase and product-form
evidence, transport admission, and device acceptance remain pending.
Existing scalar metrics, SLME
screening and ZT do not establish cell, panel or TE-device performance. Device
studies need qualified device models, geometry, operation and material inputs.
Cost studies must bind to documented routes, accepted products, quantities,
losses/yield, dates and explicit boundaries. Material proxies are not full
product costs.

## Reuse and adoption

Keep the shared study/runtime and immutable artifact design in
docs/architecture.md, and retrieve records on demand. Existing bounded contracts
include packages/models/src/domain.ts, packages/solar/src/slme.ts,
packages/thermoelectric/src/curves.ts, packages/economics/src/evaluate.ts and
packages/applications/src/product-form-cost-context.ts. These do not imply all
planned scientific or device capabilities are qualified.

Use established FOSS scientific libraries or solvers where needed; do not
create a custom scientific solver. Review provenance, license, browser fit,
resource use and independent-reference agreement. Acquire, install and qualify
dependencies only in authorized hosted workflows. A package name, proposal,
synthetic fixture or directory does not establish support. Studies may use
compatible measured or qualified FOSS-computed inputs; novel-candidate
predictions require separate model admission and validation.

## Stages and completion points

1. **Map and choose.** Inventory structure/data workflows, solver evidence,
   architecture, PV/TE contracts and cost services. Select one periodic material
   and transport observable. Specify its method, reference, units, conditions,
   resource limit and open questions. Finish with a reviewed reuse map and
   acceptance contract.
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


One source-only workflow now retains a documentary Batch II fraction-II commercial-MgO route and saves unreviewed user cost assumptions with worksheet-history integrity checks. The paper reports hydroxide precursor yield but not recovered/accepted MgO mass or accepted oxide yield, product grade/form, or a resolved calcination air-flow basis; the worksheet computes no total cost. This does not establish a specimen/structure join, manufacturing feasibility, scientific qualification, or compiler/browser admission. A read-only exact partial subtotal of entered user assumptions is now available at source level with explicit currency, category coverage and missing-context diagnostics; saved manufacturing-cost totals remain null, and compiler, browser, scientific, process and accepted-product gaps remain pending.

At source level, one immutable documentary nominal-MgO link per project binds an independently revalidated study to the canonical route, selected worksheet and derived partial subtotal; canonical study, route and worksheet records remain unchanged, `physicalJoin` stays `not-admitted`, copied links bound to another project remain inert, replacement or relink UI is not implemented, and runtime integration, compiler, browser and scientific validity remain unverified.

One attributed NIST/JARVIS upstream-computed Bi2Te3 source observation is displayed and saved as a documentary reference, with the `zz` basis unmapped and source/page version, freshness, uncertainty, specimen/form and subject-join unknown; it is not a computable `PropertyRecord`, catalogue entry, scientific join, solver input or application prediction, and native R1, compiler, browser and scientific qualification remain unverified.

Saved MgO worksheets now support two user-authored scenario cases with explicit low/base/high category assumptions and compatible-basis abstention; the derived view reports only entered-assumption subtotals, while full manufacturing cost, cost per accepted kilogram and financial rankability remain unavailable. Eleven owned Node test groups cover validation, project/session persistence, test-only arithmetic and static UI wiring; they do not establish actual Decimal.js/native R1 arithmetic or React/browser behavior. The documentary route still lacks measured accepted mass/yield and accepted product grade/form, so Task 3 and the integrated goal remain open.

## First bounded step

Before scientific code changes, prepare the reuse map and acceptance contract
for one periodic material transport study. Name material/phase/structure,
transport observable, method and independent reference, units, conditions,
uncertainty, resource limits and current components providing each input.
Record gaps and keep any cost scenario explicitly bounded. Do not claim device
performance in this step.