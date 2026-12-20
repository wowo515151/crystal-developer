# Typed Chain A graphs

The opt-in schema version 2 graph uses named ports on the existing native executor. The declared `syntheticChainAGraph` example projects two independent sets of mathematical points, runs the existing pair-distance histogram on each, and collects references to both results. The collection records source, projection and histogram identities. It produces no aggregate score or scientific ranking.

Each node declares its bindings as an array. The fixed registry checks required, duplicate, unknown and incompatible ports, distinct parent nodes, source identity, projection parameters and cycles before scheduling. The graph admits at most 16 nodes and depth 4. Limits bound concurrency, node and run deadlines, each retained value and receipt, their combined bytes, and JSON depth. Collection ports accept histogram results only, so nested collections cannot be bound as histograms.

The same scheduler coordinates both schema versions. For version 2, a timed-out or cancelled callback retains its run slot until the native scheduler acknowledges release. A bounded result can return while an uncooperative callback still holds capacity. Late results remain withheld. A trusted host can supply a hard-stop acknowledgment through the native scheduler. This does not establish worker termination.

The returned native result contains the definition, inputs, ordered results and selected outputs. `inspectChainAGraph` checks portable source, method, receipt and artifact bindings without running operators. Its result remains untrusted and grants no execution or restart authority. Histogram values are not recalculated during inspection.

The [hosted native cohort](https://github.com/wowo515151/crystal-developer/actions/runs/50560764570) at `591db845cc930dda9bfe40b5e591551fb8983f98` passed 9 checks. It covers the two-branch collection, independent retention on failure, preflight rejection, input capture, output limits, single-binding compatibility, cancellation, timeout and scheduler settlement. It does not establish browser, physical, scientific aggregation or full H1/HS acceptance.

The [hosted outcome correction](https://github.com/wowo515151/crystal-developer/actions/runs/50561539819) at `ec1d60b811fa69600a615901b273c705ac208370` passed one focused test. Portable graph inspection uses the shared unsuccessful-node policy, including reserved codes and multi-parent skip validation. The test checks resealed contradictions and valid unsuccessful outcomes. The original cohort remains evidence for its original revision.
