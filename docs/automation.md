The R1 in-page facade is local to one existing WorkbenchSession. `installAutomation(window, session)` installs `window.crystalDeveloper` and returns a cleanup function that removes that exact facade. The caller still owns session disposal. No HTTP service, remote control endpoint or postMessage command listener is installed. R0 remains unavailable; the global production registry is unchanged by this candidate.

`automation-profile.mjs` is the shared pure metadata source for implemented methods, finite bounds, retention and profile version. Every command passes the generated `HostCommand` validator, its registry-selected request validator and its response validator. Named methods use the same dispatch implementation and generated DTOs. Unsupported R2 commands return `UNAVAILABLE`. `getApiReference({section:'host'})` returns the actual versioned host definitions; individual method names are accepted as sections.

The JSON console sends an object such as:

```json
{"protocolVersion":1,"requestId":"agent:1","method":"getCapabilities","arguments":{}}
```

`dispatch` returns `{protocolVersion,requestId,method,ok,value?,error?}`. Error objects use the generated ProtocolError schema, with method, requestId and offending JSON fieldPath in details. Unknown exception messages and stacks are withheld. Named calls generate their own request identifier and resolve the concrete generated response DTO or reject with the same bounded context. This lets a native UI use typed results without creating a second command implementation.

Read `getSource()` and `getInputs()` to obtain their independent revisions and exact content hashes. `setSource({expectedRevision,source})` hashes the captured text and checks the source revision again before its synchronous replacement. `setInputs({expectedRevision,inputs})` inspects ordinary finite JSON, checks the approved R1 cost-scenario structure, calls actual native economic normalization for each scenario, hashes exact JSON inputs and checks the input revision again before installing them. Neither operation submits a study. A concurrent UI edit cannot be replaced by a delayed setter. WorkbenchSnapshot exposes current `inputRevision/inputHash` and captured `runInputRevision/runInputHash` for stale-result display.

`validate({sourceRevision,inputRevision})` captures that exact pair and compiles through the session's selected adapter. It returns bounded diagnostics and snapshot hashes without returning emitted JavaScript/maps, creating a native science run or producing study artifacts. The validation lock and busy check serialize compilation with submissions; validation does not dispose the UI-owned adapter or create a second module-global compiler service. Later source/input edits remain current; the validation response marks its captured result stale when appropriate.

`submitRun({sourceRevision,inputRevision,idempotencyKey,mode})` returns a RunRecord promptly, without waiting for TypeScript/Worker/science completion. UI `session.run()` and API submission both use the same captured controller path and selected adapter. Input replacement is carried into actual project capture, native execution and the immutable run manifest. A headless session selects standalone from startup; requesting headless execution from an existing visual session reuses its already selected adapter rather than allocating a second compiler resource. Campaign IDs are unavailable in R1.

If immutable metadata preparation rejects before the controller starts, its matching queued UI reservation is settled as failed. It cannot clear a newer submission's busy state. The failed idempotency reservation remains retained; no science execution is created by a failed hash. Hosted regression injects this platform hash rejection, restores the native hashing service and verifies that a later normal run succeeds.

An idempotency key retains its original request revisions, exact source/input hashes, mode, null campaign, budget, release/source commit, registry profile, SDK/compiler/runtime and pinned schema/pack bindings. Retry lookup precedes current-document revision checking: an identical old request still resolves its original run after later edits. A changed request binding conflicts. If a current revision contradicts its original hash, the retry also conflicts. Keys and run metadata live for this WorkbenchSession lifetime, up to256 each, with no eviction or expiration. This finite capacity accommodates the mandatory100 short-run repetitions plus adversarial/cancellation/recovery cases in the existing shared-controller regression. Per-record, event, RPC and VM bounds remain unchanged. Capacity rejects new work. Reload begins a new session; persisted project artifacts have independent native storage and permission behavior.

Poll `getRun({runId})`, `readEvents({runId,after,limit})` and `listArtifacts({runId})`. Run responses are generated RunRecord projections; full ControlledRunResult/compiler/source/emission objects are private. Each run retains at most128 events and256KiB of event data, with a16KiB per-event bound. Oversized events become explicit gap records. Ring loss returns a gap plus dropped-through metadata, the next cursor, earliest available sequence and a truncation flag. Artifact metadata and terminal state survive later editor/input edits. Cancellation is idempotent and targets the selected queued/active run; a subsequent run can use the same controller.

`readArtifact({runId,artifactId,offset,limit})` verifies that the artifact belongs to that retained run, then uses the same authorized immutable native table/JSON reader as the UI. Tables use row offsets, at most1000 rows and native page-byte limits. JSON/project bodies use UTF-16 text offsets and at most1000 code units per chunk; the returned single row has `{format:'json-text',encoding:'utf-16',text,nextOffset}`. Concatenate text in order, follow `nextOffset` until `truncated` is false, then parse the complete JSON. This remains bounded for portable bodies larger than one inspection page. Arbitrary IDs do not acquire permission. `exportProject({})` stages the actual native portable project as an immutable project artifact and returns ArtifactSummary; read it using that summary's `runId/id`. At most16 staged exports are retained. Project staging rejects bodies beyond2MiB. `importProject({data})` invokes actual project validation into a new inert project identity; it does not execute source, authorize imported artifact strings or replace current source/inputs. The response identifies the imported project and explicitly says the active project is unchanged.

The decoded project artifact is a strict text envelope: `{format:'crystal-project-text',version:1,encoding:'utf-8',text,sha256,bytes}`. `text` is the exact original portable JSON, `sha256` hashes its UTF-8 bytes, and `bytes` is that exact byte count. Pass this envelope unchanged to `importProject({data:envelope})`. The importer checks its exact fields/version/encoding/hash/bytes, then passes the original text to the native ProjectStore. It never sorts, repairs or rehashes the existing revision, input or run history. Outer artifact canonicalization can reorder envelope keys while leaving the text intact. Direct original project-object imports remain supported when their original key order is retained. Imported native hash arrays let the fixture compare revision/run/input identities after validation. Invalid transport metadata and independently corrupted inner history are rejected. Source/emission bodies remain inert and stay inside browser memory/storage during these checks.

Ordinary automation request/response and retained RunRecord projections are bounded to1MiB; input replacement is512KiB and source256KiB. The existing scientific/native artifact quotas remain in force. Responses that cannot fit are rejected explicitly. No response-size failure authorizes unsafe eviction or changes actual stored artifacts.

Profile `crystal-in-page-r1/1.1.0` adds `exportResearchPackage({})` and staged inert package restore. Export returns an artifact summary; concatenate its bounded artifact reads to obtain the research-package JSON. Source, inputs and native project history are retained. Missing events, artifact payloads, model bodies, runtime and rights evidence are declared explicitly; the package is incomplete and does not establish replay readiness.

Profile `crystal-in-page-r1/1.2.0` preserves the exact original imported package in a separate inert archive for a durably imported project. Archive contents never enter native artifact or model authority. The archive is written after native project import succeeds; these separate databases do not provide a joint transaction. If archive preservation fails, import reports a bounded warning to keep the original file without deleting or rolling back the imported project. Memory-only native projects remain explicitly unsaved.

## Candidate profile 1.3.0 shared-study read

The source profile `crystal-in-page-r1/1.3.0` adds `readSharedMaterialStudy({projectId,expectedRevision,bindingSHA256})`. Use the active project's exact ID and current project revision, and the saved study's 64-character lowercase SHA-256 binding. The revision is a positive safe integer. These identify a saved study, not a request to create one. The result is a JSON record copied from the source-revalidated saved study. The operation does not write a project revision or run a model. A project switch, disposal or revision change during the read prevents a stale result. Wrong project or revision produces `REVISION_CONFLICT`; missing, invalid, duplicate or source-mismatched bindings produce `VALIDATION_FAILED`. An unavailable native reader or active project produces `UNAVAILABLE`. Contract validation rejects malformed requests.

Obtain the identities from the active workbench project and its saved study selection. The native workbench snapshot exposes `project.id`, `project.revision` and `project.sharedMaterialStudies`; the selected record contains `bindingSHA256`. The browser automation facade does not expose that snapshot as a command. An authorized `exportProject({})` artifact contains the portable project text described above. Its `id`, `revision` and latest revision's `document.authoredRecords` provide the corresponding saved identities. Export can save current source and inputs first, so use the exported revision and confirm the study is present. A script receives these identities through its supplied inputs or other authorized context. An export hash or a formula label alone does not identify a study.

Version 1 studies bind an exact source structure and retain unknown specimen, product form and applicability where unreported. Version 2 source-reported specimen studies retain their source phase and specimen identity, with atomic structure explicitly unknown. Requested conditions and source conditions remain distinct. Typed quantities retain unit and basis; the comparison does not convert equivalent units or establish scientific applicability. Multiple documentary links can reference distinct saved studies and a validated MgO route and cost worksheet. Each link retains its exact bindings and remains documentary / nominal MgO relevance only. Physical join, accepted yield, cost per accepted mass and financial rankability are not established.

The tracked historical generator manifest does not certify the current inputs. An isolated native-generated profile has controlled SDK/agent readback evidence. Production defaults, React and deployed-origin availability remain unqualified.

## Archive reads and staged imports

`readImportArchive({offsetUTF16:0,limitUTF16:65536})` reads only the active project's archive. Subsequent chunks can supply the returned `sha256` as `expectedSHA256`. Verify contiguous offsets, stable identity, total UTF-16 length, raw UTF-8 byte count and SHA-256 before using the complete text. Reads require the original import revision hash to remain in that project's history; hashes establish byte integrity, not scientific validity or redistribution rights. Ordinary projects without an archive return `UNAVAILABLE`. Storage is limited to 32 immutable archives and 16 MiB of raw UTF-8 text, with at most 2 MiB per package and no implicit eviction. The UI can download the original bytes without canonicalizing them.

The opt-in R1 host also supports `readImportArtifactEvidence({offsetUTF16:0,limitUTF16:65536,expectedSHA256,artifact:{runId,artifactId}})`. Use the archive SHA-256 from `readImportArchive` and the original run/artifact IDs from the native project history. The returned `text` pages a JSON object containing the original project, run, summary, source, provenance, format and value. Offsets and total length refer to that JSON, while `sha256` and `bytes` identify the archived package. Continue with `nextOffsetUTF16` and the same selectors. Missing optional payloads return `UNAVAILABLE`; conflicting payloads fail validation. Evidence remains detached inert data, with no artifact selection, replay or authenticity authority.

Call `stageImport({format:'crystal-research-package',version:1,bytes,sha256})` with the exact UTF-8 byte count and SHA-256 of the package text. Append contiguous `writeImportChunk({handle,offsetUTF16,text})` calls of at most65,536 UTF-16 code units, then explicitly call `importResearchPackage({handle,newProjectId?})`. The service verifies the complete transfer and package integrity before native precommit validation. It restores a separate inert project and reports durability, unsaved state, replay blockers and missing dependencies; current source/project stay selected. Imported source is not executed. At most two stages and4MiB declared total are reserved, each package is at most2MiB and128 chunks, and open handles expire after10minutes. Finalizing stages retain their capacity until completion; session disposal cancels them. A complete import attempt consumes its handle, including failed attempts. Exact-version replay and scientific R2 remain unavailable.

`scripts/check-automation.mjs` guards the hosted environment and workspace before importing TypeScript/Vite/browser dependencies. Strict semantic checks use `skipLibCheck:false`. The fixture exercises actual generated validators, the exact unchanged reference, real TypeScript/QuickJS Worker/Dexie, competing CAS calls, interleaved UI edits, duplicate/conflicting submissions, validation without science, event reconnection/truncation, cancellation, preserved artifacts, inert native project import/export, capacity rejection and the same UI/API controller in headless/standalone/Monaco modes. Reports retain finite hash/count/boolean observations, safe error categories and strict diagnostic coordinates only. Source, emissions, source maps, projects, artifact bodies, arbitrary error messages/stacks and browser executable files are never uploaded as evidence. Actual deployed-origin behavior remains a separate browser release observation.

## Conditional documentary cost read

The opt-in native profile exposes `ctx.studies.readConditionalCost(request)` and the
local host `readSharedStudyConditionalCost(request)`. The request contains
`projectId`, `expectedRevision`, `studyBindingSHA256`, `linkBindingSHA256`,
`comparisonBindingSHA256` and `caseId` (`case-a` or `case-b`). Supply exact
saved identities from the active project and its authored records. The
read revalidates the study, documentary link, worksheet and independently
declared comparison against the same route. A stale revision conflicts;
invalid or mismatched bindings fail validation. An absent native reader is
unavailable. Reads do not modify the project.

The worksheet and declared comparison remain separate evidence. This read
does not issue a native route collection or compute a qualified manufacturing
cost. Use `cost.evaluate` with an issued route collection and scenario for
the separate native planning workflow. The registry marks these host and SDK
capabilities unavailable by default. Controlled native qualification does not
activate the deployed site.


## Native controller qualification

Run 50711302508 qualified the shared first-party controller, ledger and API
facade at source 74d780889e8f85d1cab384e4ef1493d7be114bfe. Fixed native schema
validation and non-executing host callbacks exercised competing revisions,
interleaved edits, immutable duplicate/conflicting submissions, event gaps,
artifact storage/readback, cancellation, recovery and the 256-key capacity.
Production wrappers retain their existing validator and budget defaults.

This is a native controller proof. It does not establish generated-validator
equivalence, compiler or guest execution, actual editor/browser integration,
strict typing, or public R1 activation. The December 1 browser receipt remains
dated evidence. Failed native runs 50710516852, 50710866132 and 50711083843
remain recorded in the private custody receipts. The final correction changed
only the fixture's handling of synchronous capacity rejection.
