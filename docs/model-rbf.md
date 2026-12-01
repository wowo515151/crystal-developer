# Numerical landmark RBF foundation

This seven-file source preparation introduces **rbf-landmark-f64-v1**, a closed
numerical format with one unassigned output. It provides no real descriptor facts,
rights, labels, fitted material model, retrospective campaign evaluation, native
model admission or public SDK capability. The failed Pchem campaign and its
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

The prepared manual/default-branch hosted workflow installs only existing pinned
dependencies with lifecycle hooks disabled. Its checker applies hosted/root
extension guards, verifies the existing exact Python-image pin, runs strict
TypeScript, Python tests and Python/TypeScript parity. Only bounded fixed names,
codes, positions, counts, environment metadata and source hashes are uploaded.
Synthetic models/fixture bodies remain transient and are excluded from artifacts.
No workflow execution, actual browser parity or scientific pass is established
by this preparation. Any future descriptor/model profile, real fit, calibration,
independent final evidence and native admission require separate reviewed work.
