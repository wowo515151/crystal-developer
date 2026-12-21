# Native canonical scientific imports

`ScientificImportLedger(services, identities?)` is an independent native data-admission/evidence service. Its services use the actual generated contracts, native RationalArithmetic, EconomicsEngine, SHA-256 and timestamp. Optional native identity context contains actual Phase/Specimen/Structure records, revalidated through the structural core. No public schema/registry/SDK or UI activation is included.

The JSON envelope is `{schema:1, kind, id, version, record}`; supported kinds are `structure`, `property`, `recipe`, `scenario` and `experiment`. Envelope version identifies the imported record revision, separate from any domain scenario/source version. `prepare(text)` parses/validates/copies/freezes and returns a native issued token. `append(token)` records evidence atomically; a copied/forged token does not work. `list()`, `receipts()`, `experiments(hypothesisHash)` and `compare(experimentId,version)` return immutable snapshots. Duplicate kind/id/version with equal normalized content reuses the record and retains distinct exact-source receipts; conflicting content under that identity is rejected. Distinct evidence identities/provenance remain separate. No original prediction or run is overwritten.

The profile is2MiB per file, depth40,100000 nodes,10000 array entries,128 object properties,1000 records,2000 receipts,100 hypotheses and8MiB of retained canonical ledger/context payload. Hosts must check File/Blob size before reading its text. Before JSON.parse, a bounded UTF-8 scan and lexical guard reject excessive structure/duplicate keys, including escaped Unicode key aliases. The actual JSON parser and strict JSON-wire guard then reject malformed/nonfinite/unsafe data. CIF is explicitly unsupported until a separate parser/normalization corpus passes; a view is not scientific normalization.

Structure records use the actual native lattice/site/occupancy validator and keep disorder/unresolved phase diagnostics. PropertyRecord imports use native units, values, uncertainty, source/method consistency and declared applicability; missing subject/form context remains incomplete. Scenario imports call the actual EconomicsEngine.scenario normalizer, with no inferred currency, mass model, financial eligibility or supplier availability.

Recipe records are **native ProcessRecipe bundles**: `{recipe:NativeRecipe,reactions:NativeReaction[],product:NativeProductSpec|null,outputStateId:string|null,equipment:ProcessContext.equipment}`. Reactions are revalidated through exact native conservation, recipes through validateProcessRecipe, and specified product/output/equipment context through assessRecipeProduct. Missing/failed checks remain explicit. This is distinct from mined source RecipeRecord metadata and the CD039 solid-state source projection. A mined source record cannot be relabeled into a native executable recipe. All imported recipes remain quarantined.

Every receipt records exact file sourceHash, normalized envelope recordHash, native import timestamp and immutable authority=`user_input`, review=`unreviewed`, eligibility=`quarantined`. Submitted provenance/review/origin claims remain in the source record, with their authority explicitly bounded by the receipt. `context:checked` means declared schema/reference compatibility was checked, not that an experiment, prediction, phase assignment, price or process was independently verified. No broker handles, catalogue eligibility, automatic model update, scenario revision or planner execution is issued. Existing generated validators are used; imported `$schema`/URL/code strings are never compiled, evaluated, fetched or navigated. Notes and attachment references are plain data and future UI must render them as text.

`registerHypothesis(request,resolver)` is a separate trusted native operation; import JSON cannot invoke it. Request fields are `{id,version,runId,routeArtifactId,scenarioRefId,evaluationArtifactId?}`. The resolver reads an actual saved ProjectRun, authorized retained route/cost view artifacts, and the native process context from exact pinned sources; it may resolve full prior PropertyRecords from retained artifacts or pinned native sources. Registration verifies saved source/input/run hashes, run-manifest bindings, full native-view payload hashes, route/evaluation identity, source topology through actual evaluateMaterialFlow, exact captured scenario JSON and native-normalized scenario hashes. It records actual native flow checks without turning them into a feasibility certificate. Route and NativeRecipe versions use their exact content-addressed SHA-256 versions; scenario version remains the source scenario version. This supports reconstruction after reload without depending on test-only object authority or a live guest VM. Missing native source context/full prediction records must remain unavailable/unknown, not synthesized from summary DTO flags.

ExperimentalResult is an internal native model: `id`, `outcome` (`success|partial|failed|inconclusive|not_evaluated`), exact `hypothesis` ref, known/unknown actual `specimen`, known/unknown `performedRecipe`, explicit `performedOutputId`, phase identification, input amounts, recovered/accepted mass measurements, observed PropertyRecords, provenance, attachments and plain notes. Hypothesis refs pin id/version/hash, original run/source/input hashes, route/version, scenario/version/hash and all source recipe content versions. Performed NativeRecipe step fractions record conversion/recovery/acceptance/purity separately with native conditional bases; energy/time/equipment/resources stay in that actual process record. Unknown performed operations are explicit. Actual observations may fail intended product checks and still append as useful evidence.

Optional `observedFractions` retain separate user-reported conversion, isolation recovery and quality
acceptance observations. Each entry has an `id`, `role`, explicit `basis`, `scope`, a known
decimal-string or unknown value, and provenance. The supported role/basis pairs are
`conversion` / `converted-active-reactant/active-reactant-input`, `recovery` /
`isolated-target/converted-target`, and `acceptance` / `accepted-product/recovered-product`.
Values must be decimal strings from zero through one. Unsupported roles, bases and values
are rejected. The original decimal spelling is retained.

Experiment and step scopes use the same explicit identities as resource observations. A step
must occur in the reported performed recipe. Unknown scope carries reasons and does not establish
a process attachment, even when the fraction is known. These observations can be retained when
the performed recipe is unknown. Omitted fields remain omitted for older records. Unknown is
distinct from zero. Supplied provenance remains a claim on quarantined, unreviewed input.
No recovered or accepted mass, purity, feasibility, cost or model update is inferred from these
fractions or from declared recipe fractions. At most 64 fraction observations are accepted.
Optional `resourceObservations` retain user-reported actual resource evidence. Each entry has a unique
`id`, `kind`, `scope` and provenance. Supported kinds are `energy` (J/eV), `elapsed-time` and
`active-labor-time` (s only), `consumable` (kg/g/mol/mmol, with a known or unknown resource ID),
and `equipment` (a known or unknown equipment ID). Seconds are supported locally by this
observation contract and do not extend the general physical-unit converter. Numeric measurements
retain their supplied quantities, units and reported or unknown uncertainty. Equipment identity
does not imply usage duration.

A known experiment scope uses `{kind:"experiment",id:<experiment-id>}` with quantity basis
`experiment:<experiment-id>`. A known step scope uses `{kind:"step",id:<actual-step-id>}`
with basis `step:<actual-step-id>` and must identify a step of the reported performed recipe.
Unknown scope carries reasons and preserves the supplied quantity basis without establishing a
process attachment. Uncertainty quantities must use the same basis as the measured quantity.
Omitting the field preserves older records; omission and unknown values do not mean zero.
Resource observations remain quarantined, unreviewed user input; supplied provenance fields are retained as claims. Recipe resource declarations are not
observed usage, and these records do not update cost or model inputs. The limit is 64 observations
per experiment.
Known mass measurements support kg/g on one explicit `specimen:<id>` basis, or `experiment:<id>` when specimen identity is unknown, with explicit unknown/reported uncertainty. Input amounts retain explicit species/formula basis and kg/g/mol units; no hidden mass–mole conversion occurs. Phase identification records method/version, reported fraction basis, partial/complete status and exact decimal fractions; complete reported fractions must sum exactly to1. Unknown phase fractions are not invented. Accepted mass cannot exceed recovered mass. Observations cannot reuse prediction IDs, and an existing specimen's scientific identity cannot be relabeled behind its ID. Different actual phases/specimens/processes remain separate evidence.

Failed/partial experiments may have no measured properties and unknown actual specimen/process; they still append. Comparison lists both original predictions and observations with their own units/bases/conditions, retaining missing rows. Native applicability prevents implicit phase/specimen/form/condition transfer. It computes no statistical significance, uncertainty propagation, automatic scenario update or success probability. User-reported success is not independent experimental validation.

Proposed session hooks: native UI resolves a saved run and owner-authorized retained route/cost descriptors, registers the hypothesis using immutable pack process context, then prepares/appends a bounded user file. Store the full entry/receipt as authored project evidence; never merge its record into native catalogue/planner sources automatically. Explicit user scenario revisions create new records/runs. Automation should expose the same bounded import/append path; resolver callbacks and hypothesis registration remain native ownership, not caller-provided JSON functions.

The guarded hosted checker proposes26 native cases using actual generated/native validators and actual ProjectStore/ArtifactStore records. Its saved-run fixture is explicitly synthetic and performs no compiler/VM execution or laboratory experiment. The report `imports-evidence/report.json` contains names, codes, positions, counts and hashes only. Hosted strict/runtime evidence is pending; no local dependency execution, dataset acquisition or public activation occurred.


## Native schema and domain qualification

The [bounded no-install cohort](https://github.com/wowo515151/crystal-developer/actions/runs/50708344671)
at `f4a965ab46ce8a2eef5f77890f2c03dfa2a6aa08` passed the original 26
import checks using the pinned first-party native schema runtime, its closed
249-schema inventory, and native rational and financial arithmetic. The
fixed-schema preflight rejects unsupported keywords, unresolved references
and duplicate identities. The existing domain validators and import ledger
check structures, properties, recipes, scenarios and experiments.

The cases retain failed/partial evidence against the original hypothesis,
reject conflicting identities and forged prepared tokens, and keep imported
text, URLs and code inert. Imported evidence remains quarantined user input.
This is native source-contract qualification, not generated-compiler parity,
browser transfer, physical validation or execution eligibility.

The [initial attempt](https://github.com/wowo515151/crystal-developer/actions/runs/50708122530)
failed in the workflow shell before Node started because the fixed Node
environment variable was changed by template substitution. The corrected
workflow restores that variable.
