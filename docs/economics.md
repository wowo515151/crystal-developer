# Native conditional manufacturing economics

CD-033–035 implement versioned native scenarios and manufacturing estimates;
public economic schemas and SDK services remain a later integration task.
Prices, financial results, currencies, price date, physical/formula basis and
source or user-assumption labels remain explicit. No locale currency, current
supplier quote, price, free owned inventory or favorable missing value is inferred.

The MGO comparison can retain a separately attributed Fisher Scientific U.S.
magnesium-hydroxide catalogue observation: one listed 250 g pack at 163.20 USD
each, observed 2026-12-14. Its title and description make different purity
claims (99.1% and 99%(KT)); the purity basis, feed suitability, effective price
date, availability, delivery, taxes, and uncertainty remain unknown. This is a
mutable public listing, not a quote, purchase, industrial rate, or actual
manufacturing cost. An optional case use requires explicit user declarations
of product, date, and location applicability and positive integer whole-pack
counts for low/base/high. Existing `FinancialArithmetic` multiplies the fixed
USD-per-pack fact by the entered count and displays the hypothetical pack
outlay separately. It is never merged into material-category assumptions,
route-cost differences, stored totals, cost per accepted kilogram, or financial
ranking; a simultaneous material-category entry is rejected to avoid double
counting. No route compatibility or feed requirement is inferred from the
catalogue item. Its saved record keeps only minimal attributed facts and source
links; no blanket data-reuse license is claimed.

`FinancialArithmetic` receives the pinned Decimal.js constructor from the trusted
host and clones an isolated80-significant-digit, half-even context. Its inputs
and outputs are decimal strings. It uses no Number conversion for prices or
financial totals. Ordinary physical Number values cross only the named
`physical()` boundary; their existing numerical uncertainty is not improved.
Arithmetic operations obey the finite80-digit policy; intermediate display
rounding is absent. `display()` explicitly rounds CAD/USD/EUR/GBP/AUD/CNY/CHF to
two places and JPY to zero places, using half-even. Unsupported currencies,
nondecimal/nonfinite inputs and overflow/underflow are rejected, including nonzero
constructor inputs that would underflow through long leading-zero decimals. The public API
was verified against [official Decimal.js documentation](https://mikemcl.github.io/decimal.js/).

`normalizeCostScenario` validates immutable scenario identity/version, named
low/base/high/sensitivity label, dated direct FX, location status, selected
accepted targets, inventory valuation, stock identity/grade/quantity basis,
package/MOQ and unused-stock policy. Replacement valuation is the default;
historical and assumed-zero values require their explicit data/rationale.
Every zero price needs a rationale. Source-backed values retain provenance;
user assumptions remain labeled. Ranges are user-defined scenarios, not
statistical confidence intervals. All fourteen process categories remain
priced, explicitly inapplicable, included elsewhere, or unknown. Equipment-rate
inclusions must resolve to their actual rate IDs; energy/labor/maintenance cannot
be charged again. Annual accepted output/utilization metadata is retained;
explicit operating rates do not pretend to be a capital-allocation model.

`EconomicsEngine.evaluate` always recomputes actual `evaluateMaterialFlow` from
full source records, native validators and explicit mass/equipment context.
Caller-authored pass flags and serialized evaluation objects have no authority.
Actual active withdrawals are divided by declared assay to obtain offered-material
consumption. Exact native rational arithmetic computes package ceilings and MOQ
orders within the original finite permitted offers. Revised purchase quantities
are then sent through the actual flow evaluator again. No missing supplier
availability or molar mass is invented. Material cost is consumed gross quantity
times its selected valuation; purchase cash is actual external order quantity
times purchase price. Remaining stock and charged-study MOQ surplus are separate.
Carry-recoverable and charge-study policies yield different stated allocations.

Resource charges use actual declared consumption and tariff; equipment uses
elapsed seconds, labor uses active seconds. The narrow resource conversions are
J or eV to J or kWh, kg/g, and mmol to mol within the same dimension and
with identical explicit basis. Conversion uses the exact SI definitions
of eV and kWh.
Mass-to-amount conversion requires a separately bound material model and is
not inferred for resource tariffs. Financial range limits reject underflow.
Cost sum minus justified credits
and allocation were checked conceptually against the primary
[cost composition](https://www.acquisition.gov/far/31.201-1) and
[allocation](https://www.acquisition.gov/far/31.201-4) references. This engineering
scenario does not implement government-contract allowability rules. Coproduct
credit defaults to zero and requires recoverability/allocation/value references,
an unallocated byproduct lot and a quantity no larger than actual remaining
material. Duplicate credit IDs/lots and target-inventory credit are rejected or
excluded. Batch cost is divided only by actual selected accepted-target mass,
never a larger unproduced or merely prospective amount.

Pooling requires identical declared product requirements, including purity,
dimensions and property conditions. Target IDs and requested quantities may
differ. Dimension axes are compared without order and decimal purity ignores
trailing zeros. Other declarations must match as written. When requirements
differ, batch spending and per-target flow masses remain available, while the
pooled mass, unit cost and financial ranking remain unknown or unavailable.

Outputs distinguish `material_proxy`, `partial_process` and `scenario_total`,
missing/excluded causes, known subtotal, consumed value, cash, unused inventory,
credits and accepted-mass allocation. A complete monetary scenario remains
conditional. Strict financial ranking additionally requires actual physical
flow/phase/process/quality checks to pass; incomplete or incompatible records
are separate. Ranking accepts only evaluations issued by the current native
engine; persisted records require recomputation. Scenario, source flow, context,
projected flow, flow result and output hashes are distinct. All input/context data,
including relevant full reaction records, is snapshotted before the first await.
Financial ranking requires one explicit compatible currency/date/location/product/
accepted-mass/production-scale group; unlike groups are rejected.

`recompute`, `vary`, `sensitivity` and `named` rerun actual flow and cost.
Physical variations use a bounded fixed selected DAG, not a stale-total multiplier:
reverse topological traversal first sums each lot's target/downstream demand.
The charged extent is the maximum over coproduct demand divided by its coefficient
and separate conversion/recovery/acceptance factors. Every required reactant is
then propagated at its charged stoichiometric extent. Shared intermediate demand
is aggregated before sizing its producer. The extent relation was verified against
[IUPAC E02283](https://goldbook.iupac.org/terms/view/E02283/1000); the conditional
fractions remain explicit engineering assumptions rather than empirical success
probabilities. Existing feed proportions are retained as a fixed allocation
constraint. No new OR producer, purchase source or unlimited supplier is invented;
finite original offers and the actual forward evaluator still decide supply.

Per-operation `batches` specify an explicit extent increment and basis. Required
extent rounds upward by exact rational ceiling. Serial homogeneous batch instances
are materialized as distinct native operations and produced lots, with the original
recipe template and unchanged real per-batch equipment capacity. Shared feeds and
target withdrawals consume those lots once. Operating models explicitly distinguish
fixed-per-batch and linear-with-extent elapsed/active/resource use; absent models
stay unknown. Costs aggregate actual instances under their original rate scope;
`batch-count` is an explicit driver for setup/inspection fees, while fixed study
overhead remains fixed. Ordinary physical Number projections retain their numerical
precision; no intermediate currency display rounding is introduced. Modified
numerical evidence is labeled hypothetical rather than relabeled experimental.

The expansion is bounded to64 operations/512 lots. Positive known conditional
fractions are required for backward production planning; zero/unknown yields receive
an explicit unsupported diagnostic, while direct forward evaluation can retain
failed/unknown production. Nonchemical projection supports identity-preserving
one-input/one-output processing. General factory scheduling, allocation optimization,
nonlinear scale-up and OR search remain outside this selected-DAG calculation.

The guarded `node scripts/check-economics.mjs` checks strict TypeScript semantics
and47 finite synthetic cases, including independently hand-computed base costs:
consumed materials7, process13, batch20, purchase cash13, unused carry value6,
accepted mass0.036kg. A two-stage half-yield fixture needs extents4/2 and
batches4/2 for accepted1kg: cost99. Halving final acceptance renews extents8/4,
batches8/4, equipment/labor and material demand: cost195 rather than a blindly
doubled198. Shared-intermediate and coproduct-max cases independently check the
backward demand equations, and mutation/underflow/grouping regressions remain
separate. It imports Decimal.js/Fraction.js/generated validators only
after hosted/root-extension guards and retains bounded
`economics-evidence/report.json`. No dependencies are executed on the workstation.

`EconomicRate.scope` optionally declares `selected-operation`: a rate for an absent alternative operation is excluded with an explicit `selected-operation-not-selected` reason before its quote/usage is charged. One immutable scenario can therefore hold rates for several mutually exclusive routes. Omission retains legacy `required-operation` behavior for operation-driven rates: missing operations remain missing costs. Fixed drivers default to study-wide fees; explicit `scope:'study'` is permitted only for a fixed driver. Explicit `required-operation` also requires an actual selected operation for a fixed fee; explicit `selected-operation` excludes that fee when absent. Actual selected-operation equipment/labor/resource coverage is still recomputed; absent alternative rates never cover selected usage or make an incomplete route a known zero. Scope is validated and included in scenario hashing. Independent fixtures use the same normalized scenario ID/version/hash for alternative costs35/40 and verify absent-only rates leave real equipment/labor unknown.
