# Native catalogue query

For a retained campaign, follow [campaigns.discovery.attrition](discovery-attrition.md)
to compare ordered condition rows with their original requests through the local SDK or serialized agent.

Find the [source-only evidence readers](native-evidence-discovery.md) and
[machine-readable call descriptions](native-evidence-contracts.json) before
choosing an electronic or property screen. Those readers have dedicated SDK
entries. The single-argument catalogue CLI below accepts its own query only.

The opt-in native SDK entry `packages/sdk/src/catalogue-query-native.mjs` exports
`queryNativeCatalogue({ alias, query }, signal)`. The serialized agent entry
`catalogue-query-agent.mjs` accepts the closed `catalogue.query` protocol-v1
envelope with one argument. The fixed CLI accepts that same JSON object as its
single argument through `scripts/native-catalogue-query.mjs`.

The Node host installs only the existing synthetic tutorial snapshot. Its
manifest and exact local resource names are pinned in the host, and the pack
loader verifies manifest and shard digests and record identities. No network,
caller URL, validator, registry, or verified-catalogue object is accepted in a
request. The real alias is unavailable in this host. The separate
`catalogue-query.ts` factory is for trusted native host setup with an existing
`CatalogueRegistry`; it does not provision or authorize data.

The result carries catalogue identity, typed matches and unknowns, observations,
decisions and bounded coverage. Unsupported filters and incomplete coverage do
not establish global absence. Cancellation and the existing query and pack
budgets remain in force. Serialized failures expose bounded status codes.
The default R0 and production generated-validator/guest paths remain unchanged.
The synthetic pack is engineering evidence only and supplies no physical or
source admission.

The hosted qualification uses the same fixed snapshot through the native SDK,
serialized agent and a separate CLI process, with closed-request, unavailable
alias, cancellation, budget, snapshot and unknown-result checks. It does not
qualify strict TypeScript, production guests, or the named real catalogue.

The [hosted run](https://github.com/wowo515151/crystal-developer/actions/runs/50697377326)
passed at `5d373f4de6445e75f576f005fcc2bb1f4654ade9`. The pinned
49-file source profile includes seven synthetic pack resources and the fixed
CLI entry. Five ordered checks covered three-consumer equality, unknown and
unsupported results, closed requests and unavailable aliases, cancellation,
budget and input snapshot boundaries, and safe CLI failure. The official log
archive contains identical complete report payloads in the aggregate and step
logs. The report supplies no production or physical qualification.
