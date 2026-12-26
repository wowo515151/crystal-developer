# Retained absorber thickness studies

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
