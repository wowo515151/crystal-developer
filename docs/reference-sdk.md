# Phase C generated SDK and native reference verification

## Current source candidate shared-study read

The R1 source registry defines `ctx.studies.read(request)` for a script and `readSharedMaterialStudy(request)` on the local host facade. Both return a JSON record of the saved, source-revalidated study. The request requires `projectId`, `expectedRevision` and `bindingSHA256`. The script method takes one positional object. The host method takes the object directly. The following examples show the contract shape using identities supplied by an authorized caller. Controlled native-profile readback is now verified with genuine native-generated validators. Production runtime activation remains unqualified.

```ts
import type { StudyContext } from '@crystal/sdk';
async function readStudy(ctx: StudyContext, saved: {
  projectId: string; revision: number; bindingSHA256: string;
}) {
  return ctx.studies.read({
    projectId: saved.projectId,
    expectedRevision: saved.revision,
    bindingSHA256: saved.bindingSHA256,
  });
}
```

```ts
import type { CrystalDeveloperApi } from '@crystal/sdk';
async function readStudy(api: CrystalDeveloperApi, saved: {
  projectId: string; revision: number; bindingSHA256: string;
}) {
  return api.readSharedMaterialStudy({
    projectId: saved.projectId,
    expectedRevision: saved.revision,
    bindingSHA256: saved.bindingSHA256,
  });
}
```

Use the active workbench snapshot's project ID, revision and selected `sharedMaterialStudies` record binding. A host can also read the authorized `exportProject({})` artifact and inspect its portable text for the project ID/revision and latest document's `authoredRecords`. Export may save the current source and inputs first. Supply these exact identities to the script through its authorized inputs. The SDK does not discover the active project through this read method. Hashes are lowercase 64-character SHA-256 values.

The read returns a defensive JSON copy without writing a revision or running a model. A different or stale project revision produces `REVISION_CONFLICT`; a missing, duplicate or source-invalid binding produces `VALIDATION_FAILED`. An unavailable active reader produces `UNAVAILABLE`. Malformed requests fail contract validation. Version 1 retains exact source structure identity and unreported specimen/form unknowns. Version 2 retains source-reported phase and specimen identity with atomic structure unknown. Source conditions and requested conditions remain separate, and exact unit/basis comparison does not establish scientific applicability.

Multiple saved documentary links may reference distinct studies and validated MgO route/worksheet identities. They establish nominal documentary relevance only. Physical joins, accepted yield and financial rankability remain unestablished. The source profile is `crystal-in-page-r1/1.3.0`. The historical generator manifest does not certify current inputs. The controlled native profile verifies readback; production generation, React and deployed-origin availability remain unqualified.

## Historical Phase C verification

This candidate is a hosted **in-process** integration check of the generated v1 SDK, strict TypeScript compiler policy, RunController, actual QuickJS VM, native R1 broker and the Phase B proposal catalogue. It does not prove browser Worker isolation, a real UI, IndexedDB persistence, deployment/public-origin behavior, browser-session input-schema admission or physical-device behavior. It neither adopts data nor changes active pointers, public schemas or capability availability.

The five new files are the study, its native harness, checker, this document and the manual workflow. Existing compiler/runtime/broker/storage implementations are reused without editing them. All dependencies execute only on the approved hosted runner after explicit environment/root guards and the current pinned-lock installation policy. There is no data/PDF acquisition.

`tests/reference-extension/study.ts` compiles against the actual generated `@crystal/sdk` declarations with strict checking and no DOM/Node library. It opens the proposed real catalogue, exports `catalog.describe()`, resolves an explicitly unpriced HP1 input scenario, searches the exact NBS aggregate phase with a modern melting filter and passes the **returned unknown material collection** to `properties.select`. It pages that collection, exports named tables and JSON, and emits a headless data-only table descriptor. The script contains requests and outputs, not expected scientific answers or a private native call.

The native harness uses the real `compileResearch`, `runGuest`, generated request/response validators and `createR1NativeRun`. Its runtime transport dispatches actual VM bridge messages to the real broker. The selected compiler adapter invokes the real pinned TypeScript API; no mock scientific method or precomputed answer is installed. This in-process transport is not a browser Worker or hard-stop isolation claim.

The source snapshot and an explicit **native-fixture input schema** are hashed before submission. The input contains a normalized, unpriced HP1 scenario with unknown rates/quantities and agent-selected currency/date labels. It is separate from the nominal audit assumptions resolved inside the catalogue. It does not imply Warren supplied prices or that the browser approved this fixture schema. The harness changes its caller-owned buffers after submission, then verifies that the captured source/input and scenario hashes remain exact.

Eight affected verification groups cover:

1. Actual generated SDK, compiler, QuickJS/controller and successful native method dispatch.
2. Full historical source/audit JSON crossing the VM/broker/artifact boundary, including known raw 2051 IPTS-1948, maximum ±6 intervals, source/pin/context/provenance, nominal 1 mol/0.142264077 kg and CAD 0.912840385 under illustrative assumptions.
3. Native ownership of the returned unknown phase collection; zero invalid historical v1 typed rows, explicit `PROPERTY_WIRE_UNIT_UNSUPPORTED`, exact observation evidence ID, nonempty reason and partial property coverage. Empty typed tables are not interpreted as missing raw source evidence.
4. Exact captured source/input/pack/catalogue/scenario hashes and truthful native partial-coverage metadata. There are no public routes or route cost evaluations; the described audit separately records its actual native cost-flow recomputations.
5. Bounded, hash-checked inert JSON artifact reads and successful `not_requested` headless view data backed by the explicit named material table.
6. Actual project run-manifest generation and memory-backed ProjectStore export, retaining source/input/pack/scenario/artifact hashes and actual emitted-program hash.
7. Inert portable import with no new VM/broker/native computation and refusal of a tampered pack binding.
8. Compiler, VM, broker and native-drain cleanup.

The catalogue's actual EconomicsEngine emits a fresh `cost:`-prefixed UUIDv4 `cost.id` on each recomputation. Tests validate both complete IDs and omit **only that execution identity** when comparing complete descriptions. All scientific/accounting fields, source/scenario/input/context/flow/result/output hashes, conditions, uncertainty, provenance, model inputs and limitations remain exact. No substantive hash or physical difference is normalized away.

The generated SDK declaration is a derived hosted file, not tracked Git source. Its exact byte hash must match `outputHashes` in the tracked accepted generator manifest, and it is reported separately under `generatedArtifacts`. Controller/source hashes remain independently checkable against the exact Git commit. Generated executable or declaration source is not acquired locally.

Scientific JSON and portable project text are inspected only in hosted process memory. Portable project history may contain the first-party source and emitted program as inert data for its existing store contract; it is never executed on import or written to the evidence artifact. The scientific JSON envelope itself carries source/input/pack hash bindings and exact scientific values, not executable programs. The actual memory backend is labelled memory; no durable browser persistence is claimed.

`reference-sdk.yml` rebuilds the proposal through the approved Phase B builder, leaving every current public file/pointer unchanged. It runs strict native and guest typechecks and the eight actual SDK groups. The only upload is `reference-sdk-evidence/report.json`, capped at 256 KiB, containing fixed states/checkpoints, counts, adapter versions, source/run/attempt identities, file/artifact/project hashes and byte counts. No source, emitted code, source maps, full result/scientific/project bodies, arbitrary exception messages or stacks are retained. No data proposal is uploaded by this Phase C workflow.

Hosted run **46655694359** passed strict checking and all eight SDK/native groups. The [verified receipt](verification/reference-sdk-20261201.json) preserves source, input, generated SDK, native catalogue and export hashes, including the two earlier harness failures. The subsequent [source-only data adoption](verification/reference-adoption-20261201.json) retained all prior immutable pack files and the synthetic pointer. The candidate contains158records; the current public release still contains154.

Actual browser Worker, persistent export/import, affected current-pack regression and public-origin verification remain required before release acceptance. The frozen v1 unit enums remain unchanged: raw historical evidence uses description JSON and unsupported typed rows stay explicitly diagnosed. The proposal-building SDK workflow expects the prior154-record source base; it is an authenticated preparation receipt, not a post-adoption rebuild command.

## Native profile and conditional cost

`ctx.studies.readConditionalCost` takes one object with `projectId`,
`expectedRevision`, `studyBindingSHA256`, `linkBindingSHA256`,
`comparisonBindingSHA256` and `caseId` (`case-a` or `case-b`).
The host equivalent is `readSharedStudyConditionalCost` with the same object.
Use the exact saved record bindings and active revision. The returned JSON
separates the documentary worksheet from the independently declared comparison.
Neither establishes a physical join or qualified manufacturing cost. Invalid
bindings fail validation and stale revisions conflict. Without the opt-in
native reader the operation is unavailable.

The [native reference test](../tests/native-reference-route-cost.test.mjs)
executes the unchanged [section 07 script](../tests/contracts/r1-reference.ts)
against the pinned local synthetic catalogue. It obtains actual planner routes
and a native scenario reference before `cost.evaluate`, ranks the results and
records eight artifacts, including view descriptors. The fictional CAD 35 and 40 per
assumed kg are checked independently using declared feed, molar mass, recovery,
price and equipment time. Missing energy remains unknown; a separate
counterfactual core-flow check retains unknown recovery and quality.
Run `node --test --test-concurrency=1 tests/native-reference-route-cost.test.mjs`
with the reviewed first-party native profile. Node syntax stripping and a
trusted VM test realm do not establish semantic TypeScript checking, QuickJS
or browser isolation, actual rendering, production activation or science results.

The [NIST reference](nist-srm3451-seebeck.md) provides an internal source-reference
API with batch identity and per-point uncertainties. It is not an SDK method
or a ZT input. Existing acquisition instructions in historical verification
sections are historical. Current security rules prohibit downloading source
or executable code and prohibit unapproved foreign execution.

The controlled reference test was delivered in commit 380868e63956d9b70edbc8e08a394ec1fdff9362. Its script SHA-256 is 21f401ab988a3c2357b275b1736018fb10ea822b6edaa9d0cadbf7b8aaa68e1 and its synthetic manifest SHA-256 is 64dc0a10df82b2471a6eb12a56d08e7b1e8dca402094294ae7ed312d5dc1d1ec. The tested isolated validator SHA-256 is 9c950825f64d561d174a5cf8dedf5f1ba51297c2e7dfca720226649e95afd89a. Later schema changes require fresh generation and qualification.
