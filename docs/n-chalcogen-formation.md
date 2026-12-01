# One prospective N/chalcogen formation experiment

This is a preregistered first formation-energy experiment on the fixed new
N/chalcogen domain using an explicit identity representation. No new target
values are acquired or fitted locally. The original oxide formation, volume and
gap campaigns remain failed, with their frozen criteria and history unchanged.
This experiment does not retry, retune or relabel any of them.

The successful label-blind survey 46719646968 at source 83d5937 established
925 records, 470 exact compositions and 149 chemistries. Frozen composition role
counts are 229 training, 103 selection, 71 calibration and 67 evaluation;
chemistry counts are 75/30/22/22. Membership SHA256 is
`ecfc4c5c6862b4f55b3723bad4cb3617c2d41ab5720357585d7a35bdd660deee`.
Role record counts 487/207/106/125 are also bound to the existing survey receipt.
The exact source, rights, structural collector, required N/S/Se/Te anchor,
13-element domain, two-to-four-element restriction, seed and Pchem tickets remain
unchanged. The entire exposed old 1,006-record/441-composition cohort is excluded
and independently bound. No source variant or composition is dropped based on
target values or availability. The 105 source-family proxy overlaps remain
disclosed. Actual prototype/equivalence audits and prior public 143-reference
overlap remain unknown. This is not globally unseen or independently experimental
evidence; source geometry, panels and availability have already been exposed.

## Target and representation frozen before values

The target is source-reported static OptB88 `formation_energy_peratom`, eV/atom,
with equal weight for every included source variant of an exact reduced
composition. The method/field/unit/static treatment reuse the prior reviewed
formation mapping. Signed values and exact zero remain valid; every finite source
reference beyond prediction bounds remains included. Missing, unknown, malformed,
nonfinite or incompatible data in any variant makes the entire composition
reference unknown. There is no minimum-polymorph selection or finite-only mean.
Bounded exact rational averaging rounds once to binary64; a nonzero mean that
underflows remains unknown. It cannot fabricate a valid zero. This composition
mean does not establish hull energy, Gibbs energy, phase stability, equilibrium
phase identity or finite-temperature behavior.

Features are the existing first-party identity table, in the fixed order
N, O, S, Se, Te, Al, Si, Mg, Ca, Zn, Ga, In, Sn. The first 13 are
`element_mean` of the one-hot indicators (atom fractions); the next 13 are
`element_max` (presence). The 169 table entries encode identity only, with no new
atomic-property measurements or constants. Table raw LF SHA256 is
`681484f85cf9ca1439adc7fa73804e474a34944de146e505cfc89a64d003d531`;
rights SHA256 is
`9367584c72b97b97227c5c6da9bb0c487cd4381ab4e3a67ec57c79d328917cfe`.
Both were verified against actual local bytes and Git before policy freezing.
All 26 offline features are tested against literal existing native table mean/max
semantics on synthetic binary/quaternary compositions and scaled counts. This
is feature-definition equivalence, not observed real-model browser parity.

## Fixed procedure and criteria

Each complete composition receives one training weight. The same 12 RBF/ridge
candidates use widths 0.5, 1, 2 outermost and ridge 0.01, 0.1, 1, 10 innermost.
Normalization, baseline, support bounds and at most 16 target-blind centres use
training rows only. Selection is consumed once, with availability qualification
and minimum full-reference penalized MAE; equal scores choose the first fixed
ordinal. No refit, feature search, seed search, repartition or Pfamily fallback
is allowed. Prediction bounds are [-50, 50] eV/atom; negative predictions and zero
remain valid. Unsupported/out-of-bounds/nonfinite predictions abstain without
clipping. References outside those prediction bounds remain in scores.

Before new target values the broad engineering criteria are frozen:

| Measure | Criterion |
| --- | --- |
| Reference, prediction and scoring availability | Each at least 0.8 |
| Scored MAE | At most 0.5 eV/atom |
| Full-reference penalized score vs training-mean baseline | At least 10% improvement |
| Unavailable-prediction penalty | 2 eV/atom per known reference |
| Empirical nominal 90% calibration half-width | At most 1 eV/atom |
| Observed scored evaluation coverage | At least 0.8 |
| Ranking reference margin | At least 0.5 eV/atom |
| Eligible pairs | At least 20 |
| Accuracy including abstentions | At least 0.8 |

Scored MAE and full-reference penalized score are separate. Every potential pair,
unknown reference, tie and abstention is accounted for; abstentions never receive
correct-ranking credit. Calibration/evaluation each occur once after the fit
hash is frozen. Empirical rank is `ceil((usable+1)*0.9)`, rank 65 for 71 usable
composition residuals. Chemistry diagnostics retain their own actual finite rank.
Neither residual intervals nor observed coverage guarantee future chemistry-shift
coverage or experimental uncertainty. Per-chemistry/leave-one-chemistry summaries
reuse fixed predictions without fitting, reselection or recalibration. Every
failed criterion remains in the proposal and report.

## Bounded reuse, execution and review

The survey collector has one additive optional callback, default `None`, after
validated new-domain eligibility and old-cohort exclusion. It enables private
capture of only the formation column and method. Default count-only output is
unchanged, and regression tests verify old/outside/rejected labels never reach
the callback. Exact original survey counts, role counts, membership and family
overlap are rechecked before any stage is eligible.

The new adapter reuses existing target-neutral numerical selection, prediction,
metrics and stage orchestration from the unchanged gap controller. Its gap-label
parser and old source constructor are never invoked. New signed source parsing,
population admission, stages and final target/feature proposal metadata are owned
here. Negative predictions and the new bounds are tested explicitly. No module
globals or historical failed controllers are modified. Reused historical gap
feature-profile labels are removed from the final formation proposal, whose
fresh hash binds the complete new feature definition and table/rights pins.

All structured policy/feature/fit/vector/proposal digests explicitly identify
their CPython canonical-JSON preimages. They are not JavaScript canonical hashes.
Source files and the complete proposal envelope additionally bind exact raw
bytes; line endings are not normalized for those identities. Native
`sourceModelSHA256` remains unassigned and must be recomputed from the existing
JavaScript `canonical()` preimage during a separate reviewed native export.

The owner reviews the frozen source, criteria, representation and tests before
one manual default-branch hosted attempt 1. Existing pinned Python/image,
source/rights/redirect/byte/streaming guards and temporary cleanup are reused.
No dependencies are added. Only a bounded 1 MiB metadata report and 128 KiB numeric
proposal envelope return, bound to exact source/run/commit/ref and proposal hash.
Raw source rows, individual target labels, structures, source prose and exception
messages remain excluded. Unrepresentable numerical work fails honestly.

The proposal is unadopted numerical data. Native model/weight rights approval,
native hashes/manifests, real-model browser parity and deployment performance
remain later review. A passing numerical experiment alone grants no scientific,
stability or public-model admission.
