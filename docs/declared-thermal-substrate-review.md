# Recheck a retained thermal substrate selection

The declared thermal substrate screen accepts same-subject specimen property
records, explicit measurement conditions, limits and optional geometry. Its
result is conditional declared input only. It does not authenticate phase or
specimen evidence, transfer a value between conditions, or qualify a product.

`reassessDeclaredThermalSubstrateConditions(retainedResult, changes)` first
recomputes the retained screen from its exact saved input and verifies the
result. It then keeps the selected subject, property records, limits, geometry
and uncertainty policy fixed while applying a small set of changed operating
conditions. A different specimen or modified retained output is rejected.
The result binds a selection digest and source screen digest, records each
changed condition, and returns the same screen service's gate outcomes.

Condition-mismatched observations stay `unknown` with their reason. The
service does not interpolate or copy a prior value into the new conditions.
Geometry whose form or direction no longer matches also stays unknown. An
unsupported gate remains unknown until its own evidence path is supplied.

The native SDK, headless helper, serialized agent method
`materials.thermalSubstrate.reassessConditions`, and workbench condition
review use the same service. The workbench retains the screen result only in
the current view session; editing its request clears that retained selection.
Inspection has no execution authority and all values remain unverified,
caller-declared metadata.

The focused controls use synthetic metadata only. They change temperature,
direction and product form, verify unsupported status and preserved evidence
identity across interfaces, reject a tampered retained result, and exercise
the workbench's stale-selection clearing behavior.
