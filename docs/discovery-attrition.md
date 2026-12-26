# Discovery attrition by request

Call `await reportDiscoveryAttrition({evidence}, signal)` through [the native entry](../packages/sdk/src/discovery-attrition-native.mjs) with the complete serialized generated campaign or finite-point campaign evidence object. Preserve the original digest. For the [agent entry](../packages/sdk/src/discovery-attrition-agent.mjs) pass JSON text for `{protocolVersion:1,requestId:"audit-1",method:"campaigns.discovery.attrition",arguments:[{evidence}]}` to dispatchDiscoveryAttritionAgent. The input limit is 16 MiB before envelope overhead. Reports larger than 2 MiB fail closed.

Use requests as the denominator. For a generated campaign, follow entryId into decisions and inspect tuple visits, losses, assessment attempts, metric reasons and terminal choices separately. A budget can leave a known count unvisited. A missing traversal has unknown size. The parent prototype identifies a declared design choice. It supplies no evidence of acquisition. By-class buckets with one request carry an under-sampled label. Multiple requests still require a separate independence review.

Optionally include studyRows from [the condition study](../apps/web/generated-discovery/condition-study.mjs) alongside evidence. Keep original PV and TE decision positions including unavailable slots. A ceramic decision consumes no matrix position. The reader joins each point by its supplied identity and records condition reasons separately. Additional conditions never increase the number of requested designs.

Read authored finite-point inputs and acquired projections separately. Missing requested records remain in scope. Finite points cannot establish orbital coverage. These methods have no orbital assessment branch. Unknown eligibility, retrieval and independent validation stay explicit wherever absent.

A digest binds supplied bytes after canonicalization. The reader checks relationships but cannot authenticate a source or qualify a prediction. No ranking, resumption, provider call or new calculation is authorized by the output. The [controls](../tests/discovery-attrition.test.mjs) use inert synthetic inputs only. Real hosted campaign replay, interface integration and independent validation remain open.

