# Static formation ridge preparation

This four-file addition supplies numerical primitives and synthetic tests only.
It has no dataset reader, network, subprocess, acquisition entry point, workflow
or command-line training path. No real labels are read or fitted. A future hosted
controller, actual target/partition review, source rights and native admission
remain separate. Passing these tests proves no trained-model accuracy, browser
equivalence or CD-055/CD-057 acceptance.

## Frozen profile and target

The policy pins the existing JARVIS v11 archive and proposes source-static
OptB88vdW `formation_energy_peratom` in eV/atom. It supplies neither a temperature
input nor a finite-temperature thermodynamic model. Formation energy is not
Gibbs energy, energy above hull, synthesis feasibility or measured performance.
No favorable target/hull filtering, inferred oxidation states or target-derived
descriptors are provided. Polymorphic observations remain distinct targets;
composition-only predictions cannot identify the phase or microstructure.

The domain is the same thirteen-element oxygen-containing binary/ternary profile
as the preceding survey. Inputs use exact bounded integer element counts,
reduced by GCD; formula-unit scaling preserves composition identity. Total raw
count is at most 10,000. Unknown elements cannot enter the fixed thirteen slots;
a future adapter must validate the element mapping before building them.
The existing native element allowlist cannot alone enforce required oxygen or
component cardinality. A reviewed end-to-end domain guard remains separate;
this change does not edit the native model contracts.

Identity indicators are first-party definitions, not acquired atomic descriptors.
Native `element_mean` gives thirteen atomic fractions. Optional `element_max`
adds thirteen element-presence indicators. The dimensionless table and feature
order are fixed. No relaxed-cell volume, prototype label, source ID, teacher
column, temperature or geometry feature is used.

## Objective and numerical checks

Each exact composition has total training weight one across its polymorph
observations. The minimized objective is

`sum(w_i * (y_i - intercept - z_i beta)^2) / sum(w_i) + lambda * sum(beta_j^2)`.

The intercept is unpenalized. Means and population variances use training weights
only; exact constant columns have scale one. Features are centered after
normalization to account for floating arithmetic, and the exported intercept
corrects that small centered offset. The training-only constant baseline is the
composition-weighted target mean. There is no train+selection refit.

The generic solver uses bounded partial-pivot elimination, a relative pivot floor
of 1e-12 and an independently recomputed backward residual at most 1e-10. Singular
unregularized systems fail; no pseudoinverse or silent fallback is substituted.
Inputs/weights, row count, dimensions, work, overflow and nonzero-product
underflow are bounded. Production candidates use positive regularization.

## Separate stages

The grid is exactly two feature profiles times lambda 0.01, 0.1, 1 and 10. Only
training data fit those eight candidates. Selection chooses the lowest
composition-weighted MAE with a fixed 2 eV/atom penalty per unavailable
composition; availability must be at least 80 percent. Fixed grid order breaks
ties. Calibration labels cannot choose a different candidate.

Calibration uses one maximum absolute residual per available composition,
preserving within-composition polymorph dependence. The 90 percent residual rank
is exactly `ceil((m + 1) * 9 / 10)`, computed using integer arithmetic. A rank
larger than m fails rather than being clamped or interpolated. In particular,
three calibration compositions cannot supply a finite rank-four interval.
Calibration availability and its denominator remain recorded. These are empirical
supported-composition intervals; chemistry/prototype shifts do not establish the
exchangeability needed for a distribution-free coverage guarantee.

The untouched evaluation function cannot change fit, preprocessing, candidate
choice or calibration. It reports composition-weighted MAE, full-population
baseline MAE, unavailable penalties, availability, interval coverage and ranking.
The primary interval coverage requires every polymorph observation of an available
composition to be covered, matching the calibration maximum-residual unit. A
separate composition-weighted observation-coverage statistic does not replace it.
Ranking selects at most 256 available compositions by a target-independent hash,
then enumerates at most 20,000 pairs before checking a 1 eV/atom target margin.
This is a bounded panel, not exhaustive ranking or adaptive favorable pair search.
Private row/composition identities remain in memory and are absent from exports
and returned aggregate metrics. Cross-stage source IDs and exact composition
aliases reject. These primitives do not replace chemistry/family/duplicate audits.

## Proposed engineering criteria

Before real labels, the frozen profile requires 200 training and 50 each selection,
calibration and evaluation compositions. Coarse-screening criteria are at least
80 percent availability, MAE at most 0.5 eV/atom, at least 10 percent improvement
in penalized MAE over the training-only constant baseline on the full evaluation
population, interval half-width at most 1 eV/atom and empirical interval coverage
at least 80 percent. At least 20 sampled pairs must have a 1 eV/atom target margin,
with at least 80 percent ordering accuracy. A zero-error constant baseline does
not establish a relative improvement. Missing comparisons remain failures.

These are proposed decisions for this coarse screening profile, not universal
human requirements or guaranteed achievable accuracy. Insufficient label-blind
survey populations require an explicit separately reviewed pre-fit profile
decision; no seed search, label inspection, silent minimum reduction or evaluation
reuse is implemented. Failing calibration/evaluation cannot trigger selection of
another candidate. An external future controller must enforce one frozen evaluation
and provenance; pure functions are not an authorization or anti-tampering boundary.

The observed conservative survey has only 96 training, 11 selection, three
calibration and seven evaluation compositions. It therefore cannot run this
frozen training profile. This preparation keeps that limitation rather than
lowering thresholds to fit the observation.

## Native export boundary

`feature_content` emits the existing native Features content: ordered specs,
training means/scales, exact table pin and `missing: abstain`. `identity_table`
emits the existing FeatureTable layout with a separately supplied rights hash.
`coefficients` emits only native schemaVersion1, featuresSHA256, one output ID,
weight matrix and intercept array, within a 64 KiB coefficient ceiling.

Python JSON numeric spelling is not asserted to equal JavaScript `JSON.stringify`.
The existing native canonicalizer must hash the actual exported feature content;
its reviewed hash is then supplied to the coefficient exporter and later native
manifest. No fake native feature hash, approval pin, validation receipt or
admitted-model token is generated here. Output prediction uses the native fixed
order `intercept += weight * ((feature - mean) / scale)` and training-only feature
bounds. Unsupported composition, feature extrapolation or outputs outside the
declared numeric screening interval [-10,10] eV/atom abstain; observations are not
clipped or discarded to make those bounds fit. Interval bounds are not physical
guarantees. Actual browser/offline parity, memory, latency, rights, scientific
reference checks and model admission remain future evidence.

Run synthetic checks only with
`python -I -B -m unittest discover -s tests/model-training -p test_ridge.py`.
Fixtures include independent hand/Decimal closed forms, collinearity and constants,
composition weighting, stage separation, integer quantile ranks, abstention
denominators, numerical/resource failures, deterministic order and native-layout
affine reconstruction. No external numerical library is executed.
