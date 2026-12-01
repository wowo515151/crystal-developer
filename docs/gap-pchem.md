# One static bandgap scalar target preparation

This procedure is preregistered for one hosted first fit of **source-reported
static OptB88 bandgap scalar**, averaged over every source variant of an exact
composition. Its intended decision is coarse static gap screening and ranking.
Fundamental/direct/optical classification remains unresolved by the existing
reviewed scalar mapping. Direct-allowed gap, temperature transfer, fine absorber
qualification, spectral performance, SLME and achieved photovoltaic performance
remain unknown. This preparation does not complete CD-057 or CD-059.

The formation first fit failed. The separate volume first fit failed with
MAE 3.179 Å³/atom above its 3 Å³/atom criterion. Neither is retried, retuned,
renamed or used as a favorable fallback. The new target uses the same known
population; it cannot be described as a fresh unseen population. Source geometry,
panels, formation labels and volume labels were previously exposed. Gap labels
have not been extracted during this local preparation.

## Frozen source, references and criteria

The existing reviewed normalizer maps `optb88vdw_bandgap` to `band_gap`,
`jarvis:optb88vdw`, eV and electron excitation. This procedure pins that complete
mapping and reuses its method/unit/numeric semantics. It adds no guessed physical
gap classification. The existing primary method references are the
[JARVIS methodology](https://jarvis-materials-design.github.io/dbdocs/jarvisdft/)
and [dataset description](https://jarvis-materials-design.github.io/dbdocs/thedownloads/).
Source-specific physical type review is pending before any model admission.
The exact source remains article 6815699 v11, file 64391379, CC BY 4.0,
archive SHA256 `f9e0a3309f0000d5de1ec9e49c93963109ea45e63f451103f8f6595d2eabf7f5`.
Existing source/rights/redirect/byte bounds remain unchanged.

No target or target availability influences the structural collector. All
93,902 source records are still accounted for: zero structural rejections,
92,896 outside the domain, 1,006 in-domain records and 441 compositions. The
same chemistry/composition tickets give 197 training, 97 selection, 34 calibration
and 113 evaluation compositions, with membership SHA256
`3de85431bc5d8c8df480ac008cff6c669ad48baf614c303385c37ca424738226`.
An unexpected structural rejection, membership change or disposition stops fitting.
Existing implemented grouping audits remain; source-family overlap is disclosed
and verified prototype/arbitrary-equivalence audits remain unknown.

Every finite nonnegative source number is retained, including an exact valid
zero and references above 20 eV. A missing, unknown, malformed, negative,
nonfinite or incompatible value in any included variant makes the whole
composition reference unknown. There is no minimum-gap polymorph selection,
finite-only averaging, alternative field, invented zero or adverse deletion.
Integers and supplied binary64 values are averaged as bounded exact rationals,
then rounded once to binary64. Source/reference extrema and counts above the
prediction support are reported by role after its single consumption.
An unrepresentably positive mean remains unknown; it cannot become a fabricated
valid zero. Exact source zero remains valid.

The engineering criteria are frozen before acquiring gap labels:

| Quantity | Criterion |
| --- | --- |
| Reference, prediction and scoring availability | Each at least 0.8 |
| Scored MAE | At most 1 eV |
| Full-reference penalized score vs training-mean baseline | At least 5% improvement |
| Missing prediction penalty | 5 eV per reference with an abstention |
| Empirical nominal 90% composition residual half-width | At most 2.5 eV |
| Observed coverage among scored evaluation rows | At least 0.8 |
| Ranking reference margin | At least 2 eV |
| Eligible evaluation pairs | At least 20 |
| Ranking accuracy including abstentions | At least 0.8 |

These are broad engineering screening criteria, not experimental uncertainty or
fine photovoltaic qualification. Scored and penalized MAE are separate. Unknown
references retain availability denominators; reference-known abstentions incur
the full-reference penalty. Every unordered potential evaluation pair is counted:
unknown reference, below margin, predicted, tied, correct, incorrect or abstained.
Ties/abstentions never count as correct. Reporting uses stable means for finite
extreme references; unrepresentable solver/calibration arithmetic fails honestly.

## Fixed model and one-use sequence

Only the existing 13 atomic-number/stoichiometry descriptors are used. Geometry,
old labels and the new label do not enter features. Each complete composition
has one training weight. Training-only normalization, support bounds and at most
16 target-blind farthest-point centres use the unchanged first-party RBF/ridge.
The fixed grid is widths 0.5, 1, 2 outermost and ridge 0.01, 0.1, 1, 10 innermost,
exactly 12 candidates. Selection chooses minimum full-reference penalized MAE
among availability-qualified candidates; equal scores choose the first ordinal.
There is no refit, alternate transform, reseed, domain expansion or Pfamily fallback.

Prediction support is the existing 0–20 eV gap interval. Zero is a valid predicted
number. Negative, above-20, nonfinite and out-of-training-support predictions
abstain; no prediction is clipped. A reference above 20 eV remains in all relevant
denominators and scores. Hypothetical local tests cover 0, 20, out-of-range
predictions, above-support references, source missing markers and 1e308 means;
they do not inspect real source gaps or establish their actual range.

Training, selection, calibration and evaluation are consumed in that order once.
Calibration/evaluation require a frozen fit hash, which is checked again after
evaluation. Empirical absolute-residual calibration uses rank
`ceil((usable+1)*0.9)`: 34 usable compositions require rank 32. Six wholly usable
chemistries cannot produce their finite nominal 90% rank-7 interval. Coverage is
empirical with no exchangeability or chemistry-shift guarantee. Per-chemistry and
leave-one-evaluation-chemistry-out diagnostics reuse the frozen predictions.
Every failed criterion remains in report and numeric proposal.

## Execution boundary and review handoff

The dedicated manual default-branch workflow uses the existing pinned Python,
standard hosted image, exact reviewed source acquisition guards and no added
dependencies. Local work runs only first-party synthetic tests. The manager must
review/freeze the policy and source before the single authorized hosted run and
retain its outcome without performance-driven retries. Attempt-1/process guards
are not a cross-dispatch anti-tampering authority.

Only bounded numeric data/metadata are uploaded: report at most 1 MiB and complete
proposal envelope at most 128 KiB. They bind commit/ref/repository/run/attempt;
the envelope hashes its exact proposal. Source/dependency hashes, aggregate
counts, criteria, errors, pairs, abstentions, bounds and coefficients remain
reviewable. Individual labels, source IDs, structures, acquired prose/code,
tracebacks and exception messages are excluded; temporary source remains hosted
and is removed. A failed engineering proposal remains explicitly failed.

The generic numerical model's synthetic scope certificate is not exported as
scientific authority. Native weights/feature hashes, weight rights, model
manifest/admission, browser parity, memory/latency evidence and source gap-type
review remain later work. No public predictor or fine absorber qualification is
enabled by this preparation or by a passing numerical screen alone.
