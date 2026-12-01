# Mandatory discovery and detector contracts

This defines CD-055's required outputs, support paths and acceptance obligations
from original sections 9.4, 12–14.10. It is a contract definition for the later
training, model-pack and application tasks. There are currently **zero admitted
real prediction models**; public R2 prediction/application APIs remain unavailable.
Definition coverage does not mean that any candidate or pack has passed these gates.

The existing native [domain graph](../packages/models/src/domain.ts) defines the
four profiles, exact units, AND dependencies, common declared-condition identity
and economic boundaries. Its material-discovery outputs require a prediction
leaf, possibly followed by physical derivations; existing-record evidence alone
cannot qualify a novel candidate. Detector support is separately allowed to use
documented device measurements. `inspectDomainSupport` retains unavailable,
not-evaluated and missing-model/physical-implementation-required outcomes. A named
derivation contract does not install its calculator or supply missing evidence.

## Acceptance rules shared by every row

Before training or campaign evaluation, freeze the chemical/composition and any
prototype domain, accepted geometry status, source/target mapping, operating and
measurement contexts, product form, incumbent pool, objectives, resource limits
and an acceptance-criteria artifact. Bind their versions and hashes to the pack
and run. Model/criteria changes require new identities and review; a label or
self-authored pass flag grants no native authority.

For a prediction path, that artifact declares **per output and intended decision**:
units/target method; minimum independent train/selection/calibration/evaluation
populations; chemistry/prototype/duplicate-aware separation and unresolved scope;
maximum error, required improvement over the named held-out incumbent/baseline;
minimum reference/prediction/scoring availability; and applicable interval
coverage/width and resource ceilings. Numerical values must be fixed before
selection/evaluation using available reference precision and intended decisions.
There is no universal accuracy threshold. Missing criteria cannot be counted as
a pass. Use the exact native manifest, receipt and approval bindings described in
[model contracts](model-contracts.md) and [receipt v2](model-contracts-v2.md).
The marginal v2 receipts retain their unresolved prototype/equivalence audits;
they cannot be relabelled joint-domain validation.

For a physical derivation, predeclare equations, input definitions, units,
conditions, supported ranges, boundary/interpolation conventions, independent
references, test cases and numeric comparison tolerances before validation.
Accept only after the actual implementation passes those comparisons, including
unit/context/missing-input and physically inconsistent cases. A synthetic algebra
test proves software arithmetic, not a real source association or model accuracy.
For each path, preserve source/extraction/review/phase-match provenance separately.

For both paths, freeze browser/offline feature and prediction equivalence
tolerances and initialization/inference/resource ceilings, then observe the
actual shipped artifact in each supported browser. Preserve empirical intervals,
unknown experimental uncertainty and assumption envelopes as different objects.
Coupled predictions need an explicit joint/correlation treatment before deriving
a calibrated interval; independent bars do not establish one.

Unknown or failed **mandatory hard requirements** block a qualified/competitive
result. Retain the candidate, partial outputs, reasons and budget accounting.
An explicitly allowed scenario assumption may support a labelled conditional
calculation, but does not turn an unknown scientific fact into a measurement.
Ranking must retain incomplete/unqualified candidates separately; always
abstaining, hiding missing reference labels or renaming a lookup is not success.

## Context reconciliation is mandatory

A static electronic target has no temperature model. It is neither 0 K nor the
campaign operating temperature. A static gap, formation energy, equilibrium
volume or elastic estimate may remain as a named static assessment. To qualify
a dependent operating-temperature result, require either a validated
temperature-dependent model or independently reviewed reference/reconciliation
evidence applicable to that target, geometry and operating range. Record the
bridge's method/version, inputs, applicability and uncertainty. Without it, the
dependent qualification is unknown, even if a conditional numerical calculation
can be displayed. This is a hard requirement, not optional future reconciliation.

The domain graph's common condition hash identifies a declared bundle; equal
hashes do not themselves prove physical compatibility. Bind each actual model
input/output and derivation to its full context and any required reconciliation.
Composition-only predictions retain composition scope and polymorph ambiguity.
A generated unrelaxed cell never becomes an equilibrium geometry through this
contract or through copying a prototype/phase label.

## Per-output support and acceptance

Each row includes the shared criteria above. An arrow names the defined support
path, not an available model or an installed public adapter.

| Profile/output | Prediction or physical support path | Additional acceptance obligations |
| --- | --- | --- |
| PV: fundamental bandgap and method/type | Admitted candidate predictor for the exact gap target; a spectrum-based path separately supplies the direct **dipole-allowed** gap | Preserve method, target definition and static/temperature scope. A generic direct gap cannot substitute for the allowed transition. A formula or lookup alone does not predict the new candidate. |
| PV: spectral performance | Predicted/computed absorption coefficient + fundamental/allowed gaps + thickness, temperature and pinned illumination → named SLME; alternatively an admitted fixed-condition predicted-SLME model | Validate integration against the declared independent implementation and published cases with compatible spectrum/scale/grid/interpolation/cutoff/tail conventions. Reject unsupported UV/support instead of extrapolating. Retain full-reference incident power. Fixed-condition scalar predictions cannot imply a thickness sweep. SLME is not achieved cell efficiency. |
| PV: appropriate stability assessment | Admitted method-qualified formation-energy prediction → named source-snapshot static formation-energy screening; a stronger hull/decomposition assessment additionally needs compatible competing phases, reference states and its declared calculation/model | A composition-mean formation target remains composition-only and source/method qualified. It does not establish phase stability, finite-temperature Gibbs energy, selectivity or growth. If the campaign requires hull/finite-temperature stability, an unsupported stronger assessment is unknown and blocks qualification. |
| PV: density needed for area conversion | Admitted equilibrium-density predictor, or supported equilibrium volume per atom + permitted composition-weighted mass per atom → density | Require correct per-atom units, source/method/form/context and reconciliation. Atomic number is not atomic mass. Unrelaxed prototype volume and an unrelated specimen's density cannot supply equilibrium/product density. |
| PV: synthesis alternatives and accepted-area economics | Approved target-family terminal hypotheses + precursor/film-processing routes → independently checked material flows → full scenario costs → accepted absorber mass/area; a supported uniform layer has accepted mass/area=rho*thickness | Apply the process/economic contract below, including film formation, losses, density and thickness. Active-layer area cost is not a cell/module quote. Cost per modelled peak watt additionally pins spectrum, efficiency assumption and included boundary. |
| TE: Seebeck coefficient | Admitted context-qualified S predictor or a supported transport derivation with all independently supplied electronic/transport inputs | Retain sign, V/K, temperature, carrier type/concentration or explicit doping/activation model, direction/scalar convention, form and density/porosity. Dopant fraction alone does not supply carrier concentration. |
| TE: electrical conductivity | Admitted sigma predictor or supported electronic transport calculation | Use S/m at the same context as S. A constant-relaxation-time result requires its exact tau convention, assumption/sensitivity and conversion. Electronic transport does not supply lattice transport. |
| TE: total thermal conductivity | Admitted total-kappa predictor, or compatible supported kappa_e + kappa_L → total kappa | Use W/(m*K). Require both components and matching context, including tau treatment for electronic terms. No universal lattice constant, missing-as-zero rule or electronic-only total is accepted. |
| TE: power factor and ZT | Supported S + sigma → S² sigma; compatible total kappa + temperature → S² sigma T/kappa_total | Match source/specimen or independently reviewed cross-source inference, carrier and direction conventions. Validate interpolation only within overlapping supported ranges; recalculate reported PF/ZT and retain disagreements. Do not combine unrelated tensor entries or derive ZT from gap/S/PF alone. |
| TE: synthesis and material/processed-leg cost | Target-family synthesis + densification/forming/orientation route → accepted product flows → mass and processed-leg scenario cost | Density/porosity, geometry, acceptance and product evidence must match the assessed leg. Peak ZT cannot supply gradient/device efficiency. Device power or cost/W needs separate hot/cold, p/n, contact, load and temperature-curve support. |
| Ceramic: equilibrium density | Admitted density predictor or equilibrium-volume prediction + permitted mass per atom → rho=mass_per_atom/(volume_per_atom*1e-30), with volume in angstrom^3/atom | The equilibrium, source/method, unit, context and temperature requirements above apply. An unrelaxed cell cannot qualify; crystal density alone does not establish porous-product density. |
| Ceramic: compatible bulk and shear estimates | Admitted K and G predictors or independently validated elastic calculation | Require Pa, subject/geometry, temperature/static treatment, form, tensor and averaging convention. Preserve tensors and Voigt/Reuss/Hill distinctions; no incompatible averaging pair is assembled. |
| Ceramic: Young's modulus and specific stiffness | Compatible K/G → isotropic E=9KG/(3K+G); compatible density → E/rho | Validate the declared isotropic/polycrystalline approximation and units. Require compatible density context. A scalar surrogate is not directional single-crystal response; stiffness is not strength, hardness, fracture, fatigue or lifetime. |
| Ceramic: synthesis and accepted-piece economics | Target synthesis + densification/forming/finishing/quality route → accepted piece flows → full scenario cost | Match temperature, loading convention, density/porosity, texture and form. Required strength/toughness/durability properties become additional evidence/model hard gates, not favorable-modulus substitutes. |
| Detector: EQE/responsivity and photocurrent | Documented external EQE or an explicitly supported architecture-specific EQE model → R=EQE*q*lambda/(h*c); I=R*incident_power or R*uniform_irradiance*active_area | Match device/source, wavelength, temperature, area/thickness, bias, orientation, optical power regime and gain convention. Absorption is not EQE or unit collection. Incident-on-active-area power and uniform irradiance/area are distinct. A missing area disables irradiance conversion. |
| Detector: noise current | Context-matched measured ASD or a declared validated noise-component model | Preserve one-sided spectral versus RMS convention, frequency/band, measurement/readout boundary, dark/signal/background terms and correlation assumptions. Missing terms stay unknown; a different bias's noise cannot be joined. |
| Detector: NEP and specific detectivity | NEP_spectral=ASD/R; D*=sqrt(area_cm2)/NEP_spectral; RMS current=ASD*sqrt(ENBW) only with supported frequency response and white-band coverage | Validate units and spectral/RMS distinction on real documented same-context benchmarks. Unknown ENBW is not a reported 3-dB bandwidth. Absent or zero noise cannot imply perfect detectivity. The editable scenario and all assumptions remain visible. |
| Detector: required bandwidth and any demanded speed | Same-device frequency/temporal measurements, or a separately validated transport/trapping/circuit model with the required architecture, geometry, carrier and circuit inputs | Predeclare the response/bandwidth definition and exact benchmark comparison. Missing support blocks full profile qualification. The present response-time abstention is not a speed model; an absorption-only or response-only result retains its narrower name. |
| Detector: scenario/manufacturing boundary | Compatible detector ProductSpec and processing route → accepted-product flows and scenario economics when cost is required | No universal unknown-device predictor is promised. A response/noise calculation is not a manufacturing quote or complete detector qualification. |

## Process, quantity-flow and full economics

All three discovery packs must define approved generation elements/prototypes,
site/composition/cell rules and candidate accounting. Parent geometry, exact
composition, transformations, seed/run and scoped matching/novelty remain bound.
The process path for a novel target is finite terminal reaction-template
generation with supporting analogs and applicability, exact balancing, then
precursor/processing routes. Balance alone does not supply phase selection,
kinetics, growth, purity or product acceptance. Record those unresolved outcomes.
The downstream generation/novelty/hypothesis tasks implement these contracts;
the present model parser does not claim to implement them.

For an alternatives comparison, predeclare the required distinct alternatives
(at least two to claim a comparison), search scope and budgets. Retain every
target and found/no_route_in_scope/limited/missing_data/unsupported outcome.
Fewer supported alternatives yield a partial comparison, not fabricated routes.

Before any complete cost claim, require the actual ProductSpec, final form and
accepted basis; demand propagation over all AND inputs; conversion, recovery and
acceptance separately; assay/moisture/grade; capacity/discrete batches; and
accounting for unreacted material, byproducts, rejects, reusable stock and waste.
The independent material-flow check must agree with the evaluated route. Changes
to yield, assay, scale or acceptance trigger new flows and costs.

Freeze currency/date/location, scale/utilization, price provenance or explicit
user assumptions, package/minimum orders/shipping, inventory valuation, energy,
equipment and active labor, utilities/gases/consumables, purification/growth,
forming/finishing, quality, packaging/disposal/overhead and justified credits.
Prevent double counting. Consumed inventory value, new-purchase cash, surplus
and accepted-product allocation are separate. Missing required values are
unknown; explicit zero requires its rationale. Use the existing decimal financial
and exact-flow contracts. Scenario sensitivity is not a confidence interval.

Acceptance requires the full chosen boundary's required components and product
quality to be covered before `scenario_total` or competitive complete-cost ranking.
Otherwise retain `material_proxy` or `partial_process`, missing/excluded fields
and any labelled lower bound. A scenario total is conditional on its assumptions,
not a supplier quote, experimental route validation or device/module qualification.
Incumbents must use equivalent products, method/conditions, quality, scale,
geography/currency/date and included stages; measured device performance cannot
be compared directly with a candidate's intrinsic screening score.

## Additional industrial templates

The later industrial pack also defines bounded thermal-substrate/heat-spreader,
dielectric/piezoelectric and optical screens. Require directional k plus insulation
evidence for thermal substrates; geometry and expansion compatibility for the
application; R_th=L/(k*A) only as a named 1-D conduction approximation. Dielectric/
piezoelectric outputs preserve tensors, frequency, temperature, field and
boundary conditions. Optical outputs require spectral index/absorption and
anisotropy. Any demanded breakdown/loss/damage/strength/durability metric needs
its own supported path and acceptance criteria. These are defined later-template
obligations, not added usable `DomainManifest` v1 profiles or substitute discovery
packs.

## Evidence and remaining implementation

The verified [71-group model foundation](verification/model-static-foundation-20261201.json),
[77-group composition constraints](verification/model-constraints-20261201.json),
[110-group receipt v2](verification/model-v2-20261201.json) and
[34-group descriptors](verification/composition-descriptors-20261201.json) establish
bounded software behavior. They do not establish trained scientific performance.
The separate SLME, detector and ceramic mathematical foundations define/test
conditional calculations; real source/context benchmarks and domain integration
remain separately required. No passed fixture becomes a real model or device.

CD-057 and the domain-pack/calculator tasks supply actual datasets, models,
validated adapters, source/material benchmarks and browser/resource evidence.
CD-066–073 connect compatible products, campaigns and public methods. CD-055 can
define the complete obligations before those implementations exist; its completion
must not be cited as their scientific acceptance. Manager records task acceptance.
