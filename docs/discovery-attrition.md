# Discovery attrition by request

In the owned workbench, select candidates in the live campaign and check condition coverage.
Below the condition table, compare each requested entry with its visited tuples. Use the
one-based condition row numbers to find the corresponding observations. A duplicate or
unvisited tuple contributes no new measurement. Prototype requests have no authored or
acquired record denominator. Unknown traversal size remains unknown.

The panel retains point identities before review and checks them against the campaign
digest and returned order. Changing inputs, clearing the selection, stopping review or
replacing the campaign clears the comparison. If the campaign cannot be reconciled,
the panel reports the comparison as unavailable. The tables are local display data.

## Pass an ordered study through the local reader

Keep the **original plan** before collecting rows from the [candidate condition study](campaign-condition-study.md).
The original points list supplies the order independently of the returns. Use the complete campaign object and the
live reader's rows. Exported historical coverage contains withheld observations and has a different shape.

```js
import { reportDiscoveryAttrition } from '../packages/sdk/src/discovery-attrition-native.mjs';
import { dispatchDiscoveryAttritionAgent } from '../packages/sdk/src/discovery-attrition-agent.mjs';

// Before review, retain the exact sequence from studyPlan(campaign, indices, controls).
const originalPlan = structuredClone({
  campaignSHA256: campaign.evidenceSHA256,
  identities: points.map(point => point.identity)
});
// Once the existing reviewer has returned rows, pass them through unchanged.
const input = { evidence: campaign, studyRows: rows, studyPlan: originalPlan };
const native = await reportDiscoveryAttrition(input, signal);
const request = { protocolVersion: 1, requestId: 'study1',
  method: 'campaigns.discovery.attrition', arguments: [input] };
const reply = JSON.parse(await dispatchDiscoveryAttritionAgent(JSON.stringify(request), signal));
if (!reply.ok) throw Error(reply.error.code);
const ordered = reply.value.decisions.flatMap(row => row.conditionPoints)
  .sort((a,b) => a.ordinal - b.ordinal);
```

The campaign digest must match the canonical body. Each identity must bind that digest and the
original decision slot, pins and condition. With a plan, missing, extra, repeated or reordered
identities reject the request. Preserve unknown outcomes as rows. The reader checks consistency
against the supplied plan. It cannot attest who created it or detect joint rewriting.

| studyOrder | What was supplied |
| --- | --- |
| absent | No study points. Counts convey no measurement. |
| supplied-only | Rows passed identity checks. Original order is unverified. |
| matched-plan | All 1–64 rows match the independent sequence supplied for this campaign. |

The [method inventory](native-evidence-contracts.json) documents the empty-arguments rejection probe.
Keep imports fixed. The [contract controls](../tests/discovery-attrition.test.mjs) exercise this handoff on synthetic data.

Call `await reportDiscoveryAttrition({evidence}, signal)` through [the native entry](../packages/sdk/src/discovery-attrition-native.mjs) with the complete serialized generated campaign or finite-point campaign evidence object. Preserve the original digest. For the [agent entry](../packages/sdk/src/discovery-attrition-agent.mjs) pass JSON text for `{protocolVersion:1,requestId:"audit-1",method:"campaigns.discovery.attrition",arguments:[{evidence}]}` to dispatchDiscoveryAttritionAgent. The input limit is 16 MiB before envelope overhead. Reports larger than 2 MiB fail closed.

Use requests as the denominator. For a generated campaign, follow entryId into decisions and inspect tuple visits, losses, assessment attempts, metric reasons and terminal choices separately. A budget can leave a known count unvisited. A missing traversal has unknown size. The parent prototype identifies a declared design choice. It supplies no evidence of acquisition. By-class buckets with one request carry an under-sampled label. Multiple requests still require a separate independence review.

Optionally include studyRows from [the condition study](../apps/web/generated-discovery/condition-study.mjs) alongside evidence. Keep original PV and TE decision positions including unavailable slots. A ceramic decision consumes no matrix position. The reader joins each point by its supplied identity and records condition reasons separately. Additional conditions never increase the number of requested designs.

Read authored finite-point inputs and acquired projections separately. Missing requested records remain in scope. Finite points cannot establish orbital coverage. These methods have no orbital assessment branch. Unknown eligibility, retrieval and independent validation stay explicit wherever absent.

A digest binds supplied bytes after canonicalization. The reader checks relationships but cannot authenticate a source or qualify a prediction. No ranking, resumption, provider call or new calculation is authorized by the output. The [controls](../tests/discovery-attrition.test.mjs) use inert synthetic inputs only. Real hosted campaign replay, interface integration and independent validation remain open.


## Export a pooled summary

Keep the detailed SDK report, its campaigns.discovery.attrition wire response and
workbench research packages private. They include record selections or identities.
For generated campaigns and imported or authored finite-point studies, call
`exportDiscoverySummary(input)` from the same native module or use wire method
`campaigns.discovery.summary` with the same argument. The summary response uses
a fixed request ID of `summary`. Share only the successful value after checking
permission to disclose the method and pooled totals. Retain required provider
attribution separately. In particular, the acquired method denotes PubChem SDF.

The export includes the method and trust limits. It releases requested and
completed request counts together only when each of the completed and remaining
groups has at least five requests. Otherwise counts are null. No class breakdown
is released. Repeated overlapping summaries can disclose differences, so keep
related subsets private. Counts measure requests, which may repeat a record.

The generated-discovery condition review also has a separate **Prepare pooled
summary** action after the private coverage review. It presents only the
versioned summary for explicit copying and clears it whenever the selection or
campaign changes. The detailed local inspection remains available in the
coverage view and through `campaigns.discovery.attrition`; neither is the
shareable summary path.
