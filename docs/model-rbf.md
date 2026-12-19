# Numerical landmark RBF foundation

The numerical foundation introduces **rbf-landmark-f64-v1**, a closed
numerical format with one unassigned output. It provides no real descriptor facts,
rights, labels, fitted material model, retrospective campaign evaluation, native
real model admission or public SDK capability. A separate synthetic native deployment
checkpoint described below exercises existing authority and feature preparation.
The failed Pchem and source-cell-volume campaigns and their frozen
criteria remain untouched. All local fitting/tests use invented numerical vectors.

The finite implementation checklist is: specify the numerical format and limits;
implement deterministic train-only preprocessing/landmarks; reuse the existing
weighted-ridge solver; independently verify Gaussian/affine equations; test the
closed TypeScript reader/evaluator; prepare a guarded hosted strict/parity checker;
freeze source hashes for review. No model search, dataset reader or acquisition
entry point is part of the Python module. The test module alone can emit synthetic
shared fixtures with `--export`; it never reads a dataset.

## Two normalization stages and objective

Training rows contain only `vector`, `target` and explicit positive `weight`.
Rows are canonically ordered; weighted input means/population scales use training
vectors and weights only. An exactly constant coordinate uses scale one.
Neither calibration/evaluation nor future query vectors enter these statistics.
Duplicate vectors remain weighted observations for fitting, while landmark
selection deduplicates vectors. This is a numerical weight contract, not an
automatic composition/polymorph weighting or evidence-independence policy.

Landmark selection starts with the lexicographically first scaled unique vector,
then repeatedly chooses the vector farthest from its nearest chosen landmark.
Exact ties use lexical order. At most16 are selected, or every unique vector when
fewer exist. No labels, IDs, random seed search or target-dependent ordering
determine the centres. Fixed targets/weights and source-order permutations produce
the same serialized model. Changing targets alone preserves the input normalizer,
landmarks and vector digest.

For scaled input z, centre c and positive width s:

`phi_j = exp(-sum_k((z_k - c_jk)^2) / (2*s*s))`.

The basis columns are then normalized using the unchanged first-party
`ridge.fit_weighted` training statistics. The fitted objective is

`sum(w*(y-intercept-normalizedPhi*beta)^2)/sum(w) + lambda*sum(beta^2)`.

The intercept is unpenalized; the baseline is the training-weighted target mean.
Both normalizers must survive export. The lambda convention is not an unscaled
scikit-learn alpha. This is an explicit landmark basis and linear ridge solve,
not exact full-kernel ridge, Nyström whitening, a neural network or a Gaussian
process. No uncertainty estimate or scientific accuracy is inferred from it.

The Gaussian definition and ridge context were verified using primary
[RBF-kernel](https://scikit-learn.org/stable/modules/generated/sklearn.metrics.pairwise.rbf_kernel.html)
and [Ridge](https://scikit-learn.org/stable/modules/generated/sklearn.linear_model.Ridge.html)
documentation. The implementation executes only first-party code and builtins.

## Closed format and numerical support

The root contains schemaVersion1, the exact RBF format/scope/descriptor-semantics
identifiers, input normalization/support, kernel centres/width/selection,
normalized-basis affine weights/intercept, one output bound and training
diagnostics/hashes. Extra fields, physical units, scientific-purpose aliases and
the existing affine model format reject. Training digests use Python's declared
sorted JSON convention; no native canonical manifest/receipt identity is implied.
Counts and the selection label are declarations, not an independent audit that
the source vectors, preprocessing or split actually match them.

Initial limits are512 fit rows,32 input dimensions,16 landmarks and one scalar
output. Input/parameter magnitudes are at most1e100; scales are1e-100 through1e100,
scaled coordinates at most1e6 and widths1e-6 through1e6. Lambda is1e-6 through1e6.
The parser bounds model JSON to128KiB and checks complete shapes, hashes, count
consistency, distinct centres within declared scaled support and finite numerical
values. The existing ridge solver retains its pivot/residual/work limits.

The observed training coordinate box is closed and inclusive. A query outside it
abstains, without clipping or extending the support. Excessive normalization,
affine underflow/overflow or output-range violations also abstain. Malformed JSON,
dimensions or model declarations reject. Gaussian `exp(-large)` may correctly
round to zero; this is a kernel basis value, **not a physical zero property**.
Affine/normalization underflow cannot silently supply a favorable zero.

The TypeScript evaluator uses compensated summation for the intercept and
computed affine products. This retains small terms in some cancellation cases
where sequential addition loses them. It does not recover precision lost in
Gaussian distances, exponentiation, normalization or multiplication, and does
not establish a general error bound. Overflow or nonfinite accumulation
abstains. Existing RBF output values and their hashes can change with rounding.
The focused native check compares sums of finite, already-rounded binary64
products using exact integer arithmetic. It makes no claim about the exact
real-valued Gaussian or physical model accuracy.

Coordinate boxes and fixed numeric bounds are representational safeguards, not
proof of interpolation, chemical applicability, physical constraints or valid
uncertainty. Actual descriptor generation/units, table provenance/rights,
composition/domain mapping and support policy remain future reviewed work.
No relaxed geometry, temperature, oxidation state or element fact is invented.

The TypeScript evaluator processes one bounded vector synchronously. It provides
no batch or long-running asynchronous job, Worker isolation or cancellation
claim. At most512 Gaussian distance components and16 affine terms are evaluated.
Results say `evaluated` or `abstained`, always with nativeAdmission:false and
scientificAdmission:false. They issue no AdmittedModel/NativeFeatures token and
cannot activate native inference by parsing JSON. No code/expressions are loaded.

## Verification and remaining work

Python tests use independent90-digit Decimal exponential and affine expressions,
plus an analytic two-point ridge solution and objective. They cover weighted
intercepts, constant coordinates, target-blind/farthest-point tie behavior,
deduplication/source-order invariance,32dimensions/16landmarks, support boundaries,
nonfinite/resource/shape failures and distinct kernel versus affine underflow.
TypeScript has independent hardcoded Decimal references and reader/numerical
guards. Shared first-party Python fixtures compare both normalizers, Gaussian
basis values, fitted predictions and abstention reasons in TypeScript.

Local pure checks:

`python -I -B -m unittest discover -s tests/model-training -p test_rbf.py`

Run `runRbfChecks` from `tests/models/rbf.test.ts` using Node's strip-types support.
For cross-language parity, pipe the first-party test module's `--export` JSON
into a Node caller of `runRbfParityChecks`. The transient fixtures are synthetic
data; no third-party numerical library is executed locally.

The hosted workflow uses existing pinned dependencies with lifecycle hooks disabled. Run `46713833133` passed the separate 34-case numerical report and the native deployment report with 139 groups: 110 existing groups, 13 new native groups, 3 Python oracle groups and 13 actual Chromium groups. The Chromium result is recorded from the browser report, separately from fictional receipt resource fields. Only bounded fixed names, codes, positions, counts, environment metadata and source hashes are uploaded; synthetic models and fixture bodies remain transient. These results do not establish real-model applicability, a scientific pass or CD-057 acceptance. Any real descriptor/model profile, fit, calibration and admission require separate reviewed evidence.

## Synthetic native deployment checkpoint

The finite checklist is: bind the numerical model to the existing authority;
standardize native features once; preserve affine v1/v2 semantics; freeze independent
Decimal tolerances; test native scope/integrity/resource/abstention boundaries;
prepare strict offline and actual Chromium checks; freeze the reviewed source set.
This checkpoint adds no fit campaign, model search, public SDK method or production pin.

`rbf-landmark-native-f64-v1` is a native coefficient envelope, distinct from the
unassigned numerical format. It supports both existing native manifest/receipt
versions through the unchanged `ModelAuthority` owner-pin and opaque-token path.
Its exact closed fields are `schemaVersion`, `format`, `featuresSHA256`, `outputIds`,
`sourceModelSHA256` and `model`. The embedded model keeps the numerical format's
unassigned units and synthetic scope. `sourceModelSHA256` hashes the existing
native canonical JSON of that complete model, rather than its arbitrary source
whitespace. Training vector and fitting digests remain unchanged declarations.

The native envelope preserves existing manifest purposes and receipt scopes. Only
an exact owner-reviewed native manifest/coefficient/receipt combination can bind
the numerical coordinates and scalar to real descriptor/target semantics. The
unassigned source format or its training hashes cannot provide that authority.
This checkpoint supplies **only synthetic fixtures and no real admission pins**.
Synthetic metric/unit labels exercise protocol behavior and assert no physical
accuracy. Any future real artifact needs the original independent evidence and
owner review; there is no automatic promotion through parsing or source hashing.

The envelope binds one output, at most32 ordered features and16 landmarks. Input
means, scales and raw support bounds must match the manifest exactly; scalar
output bounds must also match. Existing exact coefficient byte/hash, descriptor
hash/table rights, source/split hashes, receipt content, versioned profile and owner
approval checks all still apply. Neither a parsed numerical model, receipt JSON,
caller-supplied boolean nor copied token creates authority. Parsing does not audit
training membership, landmark selection or the scientific meaning of declarations.

`prepareHypotheticalFeatures` continues to validate actual composition/structure
contracts, allowed conditions/context, chemistry, geometry and descriptor-table
identity. Its frozen training input normalizer runs once. The RBF evaluator accepts
that opaque standardized vector, applies the fixed Gaussian basis, then the frozen
basis normalizer and affine terms. Future queries cannot update either normalizer
or landmarks. Unsupported conditions, raw feature support, numeric normalization,
geometry and declared output ranges retain abstentions without clipping. The new
format additionally enforces numerical input/standardized magnitude and input
normalization underflow guards. Affine behavior remains unchanged.

`evaluateModel` dispatches the two admitted formats. `evaluateAffine` still accepts
only affine models. RBF work is charged as `batch * landmarks * (dimensions + 2)`
for distance components, basis standardization and weighted terms. The batch is
bounded by the manifest and existing16-item cap; options remain closed, and
pre-cancellation or cancellation while awaiting output hashing discards predictions.
This finite synchronous loop makes no Worker-isolation or latency guarantee.

RBF results retain all existing native model/coefficient/feature/input/vector/context
hashes and units. Additional hashed deployment lineage carries canonical numerical
source hash, receipt hash and the original training-vector/fitting digests, with
`trainingStatus: declarations-bound-not-independently-audited`. Existing affine
output hash preimages and v1/v2 receipt interpretations remain unchanged.

`tests/models-rbf/tolerances.json` was declared before writing the new fixtures:
feature absolute/relative1e-14; basis absolute/relative5e-14; prediction absolute
5e-12 and relative5e-13. Comparison is `abs(actual-expected) <= absolute +
relative*abs(expected)`; statuses and hashes require exact equality. These software
tolerances are not uncertainty or acceptance criteria for physical models and must
not be widened after observing a failure.

The new builtin-only Python generator independently evaluates invented input
normalization, Gaussian and affine expressions at90 Decimal digits. It imports no
production code. New TypeScript checks compare raw/standardized paths and actual
opaque native features in both versions, retain source/receipt lineage, and exercise
closed fields, mismatched normalization/support, duplicate/outside landmarks,
resource limits, units, conditions, forged tokens, abstention and cancellation.
The original numerical tests and all110 existing affine/v2 native test groups
remain required. No new local dependency or replacement scientific validator runs.

Local permitted checks are the builtin Python oracle tests and first-party Node
pure/parity tests. Actual generated validators, pinned Fraction arithmetic, strict
TypeScript and browser execution remain hosted. The dedicated pinned manual
`model-rbf-native.yml` runs the original numerical checkpoint plus the new native
checker. The successful deployment run completed 110 existing native groups, 13 new native groups, 3 Python oracle groups and 13 actual TLS-loopback Chromium groups (139 total). Earlier run `46712930988` failed after 122 groups because the cancellation fixture omitted its abort signal; the one-line fixture correction passed on the later run. The production native RBF source hash and tolerance hash were unchanged. Other browser engines, independent real training evidence, physical applicability and device resource measurements remain unverified. No CD-057 acceptance, real-model claim or public activation follows. Descriptor bridge run `46715668328` at `c3f3cab` passed descriptor34, native-RBF139 and bridge13 groups with zero strict diagnostics. The bridge includes the actual generated-candidate path and adds no separate bridge-browser or scientific-admission claim.
