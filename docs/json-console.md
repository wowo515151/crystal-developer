# Visible JSON console candidate (CD-048)

The R1 workbench includes a labelled **JSON request**, **Run command**, read-only **JSON response**, and copy/download controls. It lazy-loads only for the native R1 profile. An enabled native build defaults to R1; `profile=r0` explicitly opens the R0 surface. When the native enable flag is absent/false, all URLs remain R0 and the console stays hidden. This source preparation does not activate the production flag or establish CD-048 acceptance.

Main waits for the same WorkbenchSession's initial readiness, calls the owned `installAutomation(window, session)` once, and gives the console that installed facade. Cleanup removes only that facade; Main remains responsible for session disposal. The console calls `api.dispatch(parsedJSON)`. It creates no session, compiler, worker, native services, global message listener or second scientific workflow.

Start with the visible **Prepare getCapabilities** or **Prepare getApiReference** buttons, then **Run command**. The inert request-template selector also exposes the 15 R1 operations and exact envelope shape. Template source/input revisions come from the visible session; placeholder run/artifact IDs and input data must be replaced using earlier responses. Preparing a template does not dispatch it. The help drawer explains discovery, atomic source/input replacement, exact-snapshot validation, idempotent submission, polling, cancellation, event cursors, artifact paging and project export. Versioned publication documentation remains linked through **For agents**.

Every request is bounded at 1 MiB of UTF-8 before parsing. The first-party structural scanner rejects duplicate names (including Unicode escape aliases), malformed grammar, depth above 64, more than 100,000 nodes, arrays above 10,000 entries and objects above 1,024 names before JSON object allocation. The existing wire inspector additionally rejects nonfinite numbers, prototype keys, lone Unicode surrogates and nonordinary wire data. No `eval`, Function constructor, script insertion or interpretation as host code occurs. Actual method schemas, revision/availability/ownership/idempotency guards and native quotas remain in the shared dispatcher.

Responses retain the exact protocol envelope and bounded data/error. The native response value bound is 1 MiB; UI envelope allowance is 8,192 additional bytes and formatted text is bounded at 2 MiB. The visible response sequence distinguishes successive rejected requests whose native requestId is `invalid-request`. Copy first uses the actual browser clipboard and falls back to focusing/selecting the response for ordinary keyboard/touch copying. Download produces the exact displayed JSON, not a visible-page subset or a generated executable. Request/response fields are not persisted independently into project data.

The same workbench marks prior results stale when source revisions differ or current input revision/hash differs from the captured run input. Inspection, request preparation, source/input replacement and validation do not automatically execute science. `submitRun` is the explicit execution command; status and artifacts remain bound to its returned immutable run ID.

## Normal-control example

Prepare and run:

```json
{"protocolVersion":1,"requestId":"agent:1","method":"getCapabilities","arguments":{}}
```

Then use getApiReference with `{"section":"host"}`, getSource and getInputs. setSource takes `{expectedRevision,source}`; setInputs takes `{expectedRevision,inputs}`. Use their returned revisions for validate and submitRun:

```json
{"protocolVersion":1,"requestId":"agent:2","method":"submitRun","arguments":{"sourceRevision":3,"inputRevision":2,"idempotencyKey":"my-study-1","mode":"visual"}}
```

The numeric revisions above are illustrative and must come from actual prior responses. Poll getRun with its returned runId. Use readEvents `{runId,after:0,limit:20}` and listArtifacts `{runId}`. For a table, readArtifact offset/limit count rows. For JSON/project artifacts, the page has one `{format:"json-text",encoding:"utf-16",text,nextOffset}` row: append its text and follow nextOffset until truncated is false, then parse the complete JSON. The public per-request limit remains at most 1,000. exportProject returns a staged summary; use that summary's runId and id for the same chunked inspection. Its complete value is `{format:"crystal-project-text",version:1,encoding:"utf-8",text,sha256,bytes}`. Verify that exact inner text's UTF-8 bytes/hash and preserve it unchanged. `importProject({data:envelope})` accepts this envelope; do not regenerate the project text by parsing and reserializing its document, because its exact-order hashes are authoritative. A staged export is not a scientific RunRecord. Imported portable projects stay inert and do not replace the active source. R2/campaign operations return UNAVAILABLE.

## Prepared hosted proof

Manual `.github/workflows/console.yml` uses the existing full-SHA reviewed actions, hosted Ubuntu/exact Node, guarded hook-disabled exact-lock installation, generated contracts and strict DOM/Worker programs with `skipLibCheck:false`. `scripts/check-console.mjs` builds the actual app through the existing native-gated interface fixture. No dependency or browser execution took place locally.

`apps/web/tests/console-checks.mjs` exercises all discovery/configuration/validation/submit/poll/events/artifact/export assertions through labelled inputs, buttons and response text only. It contains no page-JS evaluation or direct hidden API dispatch. It independently checks exact source/input hashes, revision and idempotency conflicts, actual successful run and retained JSON, input-stale indication, complete UTF-16-chunk portable export, malformed/duplicate/oversized/deep/no-eval requests, R2 rejection and exact response copy/download. A separate injected missing-clipboard API touch context checks the visible manual fallback. Teardown alone uses the native owner's dispose method; no scientific assertion depends on it.

Seven pure first-party parser tests run without dependencies. The bounded JSON artifact is only `console-evidence/report.json` (2 MiB maximum), recording source/repository/workflow/run/attempt identities, source hashes, strict diagnostic codes/validated paths, safe checkpoint codes/counts/hashes and observed outcomes. It contains no request/response/source/artifact/project/emission bodies, raw exception/console/stack strings, screenshots or executable artifacts. Actual hosted console interaction and its prerequisite CD-045/047 acceptance are required before claiming CD-048 complete.

Command checkpoints distinguish exact validation, first submission, duplicate retry, conflicting retry and status polling before/after their normal control actions. Each checkpoint exposes only an allowlisted `request.method`/bounded request ID and safe response hashes/counts/codes. At most the last 64 completed-command checkpoints are retained, with a separate total count; request arguments and response bodies remain excluded. This makes controller/adapter failures distinguishable from a UI request-sequencing failure without adding a hidden dispatch path.
