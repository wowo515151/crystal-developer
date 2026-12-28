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
