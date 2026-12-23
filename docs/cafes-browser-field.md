# CAFES standalone field inspection

`apps/web/cafes-field/index.html` mounts an explicit catalogue and field selector.
Loading the catalogue and inspecting a field are separate actions. Changing the
selection or cancelling suppresses late results. The existing stored-QH9
DataViewer evaluator produces a bounded display grid. No solver runs.

The browser adapter expects same-origin `/cafes-catalogue-assets/catalogue.json`,
`stage-report.json`, and `payloads/<sample>__<frame>.json.gz`. A host must
provision these reviewed CC BY 4.0 assets separately. The adapter pins the two
indexes and verifies each selected compressed and decoded payload, source
extraction identity and geometry frame. Missing assets are reported as
unavailable. No provider requests, arbitrary URLs, or fallback calculation are
supported. Attribution is Li and Sun, DOI 10.5281/zenodo.23068308. The staged
selection retains one frame per molecule from the first shard.

The hosted harness provisions only two payloads and compares their browser and
native observations, including derived CUBE hashes. It also checks cancellation
and an unprovisioned selection. This does not qualify all 100 records, scientific
accuracy, a public deployment, or integration into the owned workbench.
