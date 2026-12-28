# Retained absorber thickness studies

## Review one incumbent against ordered challengers

Use [createAbsorberComparison](../packages/sdk/src/absorber-comparison.mjs) when the host has retained the
[application comparison](../packages/applications/src/photovoltaic-comparison.ts) alongside its exact input records.
The following example assumes those records are already available to the host.

```js
const reader = await createAbsorberComparison({records, retention}, receipts);
const request = {incumbent, selections};
const local = reader.compare(request, signal);
const reply = JSON.parse(reader.dispatch(JSON.stringify({
  protocolVersion:1, method:'catalogue.absorber-comparison', requestId:'review1',
  arguments:[request]
}), signal));
if (!reply.ok) throw Error(reply.error.code);
```

Use a single thickness in the incumbent selection. Supply 1–127 challenger selections using the
study shape below. They share the existing 512-point and 8192-comparison limits with the incumbent.
Each challenger keeps its zero-based index and point order. Invalid selections have an explicit reason and
an empty point list. An unavailable incumbent prevents comparisons throughout the request.

Supply up to 128 host receipts. Each contains `recordIds` in challenger then incumbent order,
`comparison` with the original two-row application result, and `sha256` over canonical JSON of
`{comparison,recordIds}`. The reader compares both complete assessments with reviewed records,
including their original intervals. It requires distinct structures, matching fixed conditions,
incident reference descriptors, model and method, dataset and rights hashes, validation split and
calibration. A matching receipt carries forward the application's signed right-minus-left screening
difference in unit 1. Reversing roles requires its own receipt. A different thickness, missing
receipt, mixed route or different incident source gives a reason alongside the retained point.
The digest binds supplied content. It cannot establish who produced it. The role of incumbent
is a caller choice and confers no benchmark status.

The application may carry a **conditional accepted-film area basis** only when the native feature token
binds the exact candidate structure, phase, composition and input digest; the product target has the same
composition and exact phase; the declared film thickness and temperature match the screening request; and
the process evaluation and inspected lot identify the same target, lot, route, price date and inspection.
The lot must reconcile inspected area into accepted and rejected area, have no unresolved rework, and its
accepted area must equal accepted mass divided by the inspection-referenced density and thickness. This is
a host-supplied process estimate for accepted absorber film. It does not price a cell, contacts, substrate,
encapsulation, module or energy output. The structures and costs in software controls are synthetic and
do not establish a real material, quote, process capability or manufacturing acceptance.

The application row still leaves cost per modeled watt unavailable. The SDK can add a separate
`modeledWattCost` entry only when that exact application receipt has a conditional accepted-film area basis
and the retained inventory has exactly one independently pinned finite-band record with the same full
candidate/phase/input/method/spectrum binding, thickness and reference descriptor. The existing inert
absorber-study review must accept it; its finite-band method and scope, full reference coverage, reference
and absorption source digests, incident power, maximum power and their efficiency ratio are checked before
the SDK computes `CAD/W` (or the retained currency per watt). Each output carries the exact retained record
and review/rights receipt digests, source identities, and the accepted-lot basis. Duplicate, missing or
inconsistent records remain withheld. The agent adapter uses the same reader.

Two retained paired-AM0 reports (`.runtime/goal-20261214-1140/source-bound-cost-cases/candidate-v1` and
`candidate-v5`) and hosted diagnostic summaries do include incident power and maximum power. Their per-case
summary rows do not carry candidate, phase, structure-input digest, selected method binding or accepted-film
lot; they therefore cannot be joined to CD-060 accepted-area costs. They receive no cost-per-watt credit.
Never substitute a separately integrated reference, nominal irradiance, standard test condition or a
fraction of peak power. This remains finite-band screening, not a measured module result or qualified
device cost. The [shared interpretation](../packages/applications/src/photovoltaic-comparison-boundary.mjs)
keeps modeled screening, measured module efficiency and accepted-film area cost separate. The reported
intervals do not bound a paired difference. Device and measured module gains, rankings and manufacturing
approval remain unavailable.

The host-side [agent adapter](../packages/sdk/src/absorber-comparison-agent.mjs) exposes the same reader
dispatch contract while keeping retained application receipts outside agent requests. It applies the same
subject and lot checks as direct SDK use; it does not confer trust on host-supplied evidence.

The [reader](../packages/sdk/src/absorber-study.mjs) answers which exact thicknesses have retained conditional evidence for each selected phase. The existing [candidate comparison](../packages/applications/src/photovoltaic-comparison.ts) remains the common-condition device and economics route. Here every selection keeps its requested route and point order, including repeated points. Complete means every requested row had exactly one reported point. Each fraction uses unit 1. No point is ranked, interpolated, extrapolated or treated as achieved efficiency.

## Calling the reader

Use the [inert examples](../tests/absorber-study.test.mjs) for the complete field shapes. With host-retained records and independently reviewed pins, call

```js
const api = await createAbsorberStudy({ retention, records });
const request = { selections: [
  { binding, route: 'finite-band', thicknessesM },
  { binding, route: 'fixed-model', thicknessesM }
] };
const report = api.inspect(request, signal);
const reply = JSON.parse(api.dispatch(JSON.stringify({
  method: 'catalogue.absorber-study', protocolVersion: 1, requestId: 'study-1', arguments: [request]
}), signal));
```

Each binding fixes candidate and phase IDs, exact structure input digest, source spectrum digest, temperature K, orientation and method digest. The last digest identifies a host-reviewed common protocol, including all assumptions except the requested thickness. Source descriptions use native vacuum wavelength nm or photon energy eV with axis-specific spectral density units. Match numbers exactly after upstream unit preparation. Invalid selections remain excluded in place. Point exclusions retain competing IDs and reasons. Missing candidates, mixed phases, duplicate evidence, unknown results and different profiles cannot substitute for each other.

## Custody and interpretation

Each host pin carries a unique record ID, SHA-256 of UTF-8 [canonical JSON](../packages/imports/src/json.ts) of the entire retained record, review scope and separate review and rights receipt digests. Resolve the receipts and verify source bytes, phase identity, protocol, independence, held-out membership and local-use rights before issuing pins. This reader checks declared metadata and integrity against those pins. It cannot authenticate the host, prove splits from partition hashes, validate source bytes or create authority. The fixtures create dummy pins to exercise the boundary. They supply no scientific evidence. The agent can submit selections only.

- **finite-band** reads fields from a retained [finite-band result](../packages/solar/src/slme.ts), paired with reference and absorption descriptors. This narrow reader requires absorption in inverse metres on an eV axis with declared support across both active bands. Linear gap policy, full coverage, scenario, spectral band and finite thermal truncation must match. The reported refinements represent numerical estimates only. Experimental uncertainty stays unknown. A [full-reference result](../packages/solar/src/referenced-slme.ts) has a different denominator and requires a separate review. Neither route establishes public availability.
- **fixed-model** reads the performance output of the [assessment](../packages/models/src/photovoltaic-candidate.ts) with the distinct four-part [model split](../packages/models/src/manifest.ts). Each requested thickness requires its own retained assessment and calibrated fraction interval. A supported scalar can coexist with absent stability or gap heads. This route requires a structure-specific hypothetical geometry, declared independent scope, validation and calibration digests, matched spectrum and orientation, and permitted model rights. Composition-only predictions cannot distinguish polymorphs. The assessment carries a calibrated interval, separate from experimental error.

The constructor snapshots up to 256 records and 256 pins in 8 MiB. Duplicate IDs fail setup. Per call the limits are 128 selections, 64 thicknesses per selection, 512 total points, 8192 point-record comparisons and a 2 MiB report. Use smaller batches when a request exceeds these limits. The reader performs no spectral integration, prediction, acquisition, public distribution or device qualification.
