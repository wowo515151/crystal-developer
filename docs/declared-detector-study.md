# Declared detector studies

The opt-in native SDK entry `packages/sdk/src/detector-study-native.mjs` exports
`declaredDetectorStudyProfile` and `evaluateDeclaredDetectorStudy(request, signal)`.
The serialized agent entry `detector-study-agent.mjs` exports
`dispatchDeclaredDetectorAgent(text, signal)`. Protocol version 1 accepts
`detectors.describe` with no arguments and `detectors.evaluate` with one request.
These entries do not activate the default R0 or the held production guest.

The closed request contains `schemaVersion: 1`, `spectrum`, `scenario`, `point`,
`illumination` and `noise`. The [existing detector contracts](detector-contracts.md)
describe each field and its units. The [synthetic fixtures](../tests/detectors/fixtures.ts)
show how to construct matching declarations. Edit the scenario and its explicit
EQE binding together. A change to bias, temperature, area, orientation or source
does not establish a new measurement. The study accepts at most 32 KiB and 32
items per array. Null illumination or noise yields unknown dependent outputs.

The shared controller normalizes the external no-gain EQE, prepares a private
native detector, and calls the existing response and noise calculators. Returned
input and result digests bind canonical JSON, including the method and input
digest. They establish identity, not scientific truth or source rights. The
returned input is a frozen copy and no reusable native token is exposed. Noise
baseline, one-sided density, band, ENBW and response declarations remain explicit.
Response time and experimental uncertainty remain unknown. Incompatible
bindings reject, and missing support withholds dependent metrics. The signal is
checked before work and after hashing; synchronous calculation is bounded and
is not a cancellable worker.

The [hosted check](../scripts/check-declared-detector-study.mjs) exercises both
native entries with authored synthetic inputs and the existing Decimal reference
values. It does not establish measured device performance, source admission,
strict TypeScript qualification or public R2 availability.

## Retained evidence

The separate opt-in native SDK entry
`packages/sdk/src/detector-study-evidence-native.mjs` issues a live result for
retention. The ordinary evaluation entry remains data-only. The project helper in
[`declared-detector-project.ts`](../apps/headless/src/declared-detector-project.ts)
appends only a live issued study to the selected project at its expected
revision. It retains the declarations, results, method, digests and unknowns.
The native issuance path checks a pinned source closure and records the Node
version and issuance source hash. Runtime binary identity remains unavailable.
Existing research packages preserve the
record as inert data. Inspection checks integrity without executing or trusting
the result. A fresh explicit evaluation is required for a new append; an
optional parent digest preserves the original record's lineage. No source,
device or production qualification follows from saving or reopening.

The [native retention check](../.github/workflows/declared-detector-evidence.yml)
completed in [run 50737036795](https://github.com/wowo515151/crystal-developer/actions/runs/50737036795)
at `75cb1ca8b0b1bc8c61ae2a7bf9476c58c504b5cd`. Source verification and the
mandatory assertions succeeded. The check uses a memory project backend and
authored declarations. It covers live-only save, revision conflict, tamper
inspection, inert package restoration and explicit fresh lineage. It does not
establish browser durability or physical qualification. Earlier failed runs
remain dated evidence. The last failure reached portable packaging, where the
fixture did not meet the existing import input contract.

## Owned workbench

The Declared detector study section evaluates an editable, bounded declaration
through the shared detector calculator. The initial EQE is an authored
synthetic example, with its source declaration in
`packages/chains/src/declared-detector-workbench.ts`. Update the explicit EQE
binding alongside any changed device conditions. The view reports unknown
illumination, noise and response time where the inputs do not establish them.
Editing invalidates the current result and its export until a fresh evaluation.
Applying invalid common conditions identifies the affected fields beside the
controls and moves focus to the first error. Invalid study or portable JSON
is identified beside its editor. Editing clears the displayed errors. These
messages report validation of declarations, not verification of the device.

Export copies the captured study, including its input and result identities.
Pasted study text is inspected for integrity only and remains untrusted. It
does not run a study or issue native project-save authority. Cancellation
suppresses late publication; the bounded synchronous calculation is not a
worker-stop guarantee. The existing source, device and production limits apply.
Editing pasted text during inspection cancels that inspection and retains the
previous result and its export identity. Inspect the edited text explicitly.

The [owned-browser cohort](https://github.com/wowo515151/crystal-developer/actions/runs/50739365732)
completed at `59fff1352a5c1d66e1b8292309d0656f010e97fe`. Its mandatory
stock-Chrome checks exercised the owned build, condition editing, binding
rejection, cancellation, captured export and inert inspection. This establishes
the bounded form workflow for the authored example. Browser storage durability,
physical accuracy and the separate CD079 storage checks remain unqualified here.
