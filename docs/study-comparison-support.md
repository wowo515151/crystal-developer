# Study comparison counts

To report how many study results changed after a cancellation, run the comparison from the source directory. Supply the selection line and the complete sealed package on standard input as described in the [history guide](study-attempt-project.md). Keep both settlement digests independently.

```sh
node apps/headless/commands/compare-study-attempts.mjs --counts-only
```

The reader checks the project, revision, package digest, two settlements and their order before it prints any counts. Omitting the flag prints the detailed report. Other arguments produce an error with empty standard output.

For example, suppose two nodes completed in both attempts and a third finished only after recovery. The earlier attempt was cancelled. One paired artifact changed.

```json
{"schema":"typed-study-history-counts@1","pairedSuccessfulBoth":2,"unchangedArtifact":1,"changedDigest":1,"unpaired":1,"beforeCancelled":1,"afterCancelled":0}
```

Only paired successes contribute to the two digest counts. A missing result on either side counts as unpaired. The two cancellation flags describe the attempts as a whole. This summary omits names, paths and digests. The original input package can still contain private values from earlier revisions. Keep it local and review the counts for sensitivity before sharing.

Use `node --test tests/study-comparison-counts.test.mjs` for isolated synthetic custody controls. The fixture is local and synthetic; it does not access a user project or remote service.

## Compare a recovered study with a fresh run after reopen

Save three attempts of the same study in order. Retain each settlement digest
in independent custody at the time of the run.

1. Save the interrupted attempt. A cancellation may leave completed siblings.
2. Recover with the host's own checkpoint and current rights. Save the new
   settlement. Only the input digest may change between these first two runs.
3. Start another attempt with the recovered settings and no checkpoint.
   Save that settlement with a distinct attempt ID, then seal the project once
   for this review. Keep the package digest independently.

Add `cleanSHA256` to the usual selection line. Set `beforeSHA256` to the interrupted
receipt, `afterSHA256` to the recovery receipt and `cleanSHA256` to the fresh one.
Use the final revision and its package digest. The input remains one JSON line
followed by the sealed package text.

```sh
node apps/headless/commands/compare-study-attempts.mjs --check-recovery
```

SDK consumers can call `inspectStudyRecoveryParity(text, selection, signal)`
from the same [reader](../apps/headless/src/compare-study-attempts.mjs).
Read `positions` in the original node order. A position is `matching` or
`different` only if both the recovery and the baseline succeeded. Otherwise
it is `incomplete`. The separate `priorDigestMatches` field compares against
the interrupted attempt and is null for an unpaired outcome. An edited mesh
may legitimately change that earlier digest. The command can succeed with
a disagreement. Check `allArtifactsMatch` before reporting agreement.

A changed calculation, source, environment, permission record or graph
rejects the selection. The report omits IDs and digests. The package can still
contain private inputs. Keep it local. Agreement describes the recorded
artifacts only. A matching history cannot prove independent execution,
scientific validity, source authenticity or present-day permission. Reopening
never loads a checkpoint or starts an operator.

## Molecular study recovery

Native hosts can call runMolecularStudy in apps/headless/src/molecular-study.mjs with the pinned retained receipt text, a direction and ordered requests, attempt identity, authorization and checkpoint publication callbacks, optional prior custody and an abort signal. Inventory retains the compatibility rows. Coverage reads their accounting after a durable parent checkpoint. Duplicate selectors keep distinct request IDs. Attempted and completed count scientific work only.

The recovery comparison counts two study nodes. Verify individual requests against the retained Inventory value before export. The portable project carries settlement digests only. Neither the molecular rows nor live reuse authority can be recovered from them.

For a position review, call inspectMolecularRecovery with the sealed text, independent recovery pins, locally retained receipt text and original selection. The reader reconstructs the metadata table and accounting with the fixed compatibility predicate. It checks the graph, ordered inputs, interrupted Inventory and both complete outputs. The result uses zero-based request and duplicate positions. Pair positions follow the retained method or record order. A mismatch withholds the entire review. The output omits selectors, request labels and checkpoint material. Matching digests do not establish an independent run, permission or scientific admission.

### Review a molecular cohort offline

Run `node apps/headless/commands/compare-study-attempts.mjs --check-molecular-recovery` from the source directory. Supply the following UTF-8 inputs on standard input in order. End each of the first three lines with LF or CRLF.

1. The independent project and settlement selection for `--check-recovery` (1,024 bytes).
2. The original selection as compact JSON (8,192 bytes). Use `direction` and `requests`. Each request needs a unique `requestId` and either `recordCid` for `record-first` or `methodId` for `method-first`. Preserve the original order and repeated selectors.
3. The retained receipt as a single JSON string (65,536 encoded bytes). Apply `JSON.stringify` to the original UTF-8 text including its final newline if present. Reserializing the parsed object can change its digest.
4. The complete sealed package (2 MiB).

The reader prints one JSON report on success. It accepts no paths or URLs. A rejected review leaves standard output empty. Keep the report local because even the order and failure categories can describe a private selection.

Use `requestCounts` for the request funnel and `uniqueSourceRecordCount` for distinct source records. In method-first mode the requests are methods, so the returned record count at the request level is zero even when eight source records were screened. Duplicate rows refer to their first position. An unassessed rights failure means the source summary supplies no item-specific permission. A retained summary provides no raw structure body for scientific execution.
