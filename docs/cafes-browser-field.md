# CAFES standalone field inspection

For application-free selection and the ten-record native cohort, see [native retained-field evaluation](cafes-field-study-native.md#native-retained-field-evaluation).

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

## Optional owned-workbench catalogue

The owned-workbench builder accepts `{ cafes: 'catalogue' }` to provision the
100 retained compact viewer payloads, both indexes, and the source notice.
The default build remains unprovisioned. `{ cafes: true }` retains the existing
two-payload fixture. Raw samples and the source shard are excluded.

The hosted catalogue fixture checks the build budget, every payload identity,
two additional browser/native field comparisons, cancellation, and a deliberately
withheld HTTP asset. This covers the retained first-shard selection and does not
establish all-field accuracy, broader dataset coverage, or public deployment.
Li and Sun's CC BY 4.0 attribution and conversion details are in
`cafes-catalogue-assets/NOTICE.md` in catalogue-mode builds.
The dataset notice requests citation of Li and Sun, *Automated Many-Body
Simulations of Strongly Correlated Systems Using a Correlation-Aware Agentic
Framework* (2026), [arXiv:2610.00943](https://doi.org/10.48550/arXiv.2610.00943).
Retain the dataset citation, license link and description of changes when
sharing adapted data. Review the rights of any additional material separately.

## Save a displayed field study

In an opt-in owned-workbench build, open or create a project, load the CAFES
catalogue and inspect a field. Save the displayed observation explicitly to the
active project. Changing the selection or project revision requires a new
inspection. Saved observations retain the selection, source identities,
attribution and sampled values. The source payload and derived CUBE are excluded.

List saved observations to inspect them as untrusted records. Export the active
project package to text and inspect it to verify the retained record without
evaluating a field. The standalone field view remains available without project
storage. Imported records confer no execution authority or scientific accuracy
qualification.

The export contains the native project history and source and input snapshots,
which can include unrelated authored records and private information. Review
the entire package and confirm permission before sharing it. The field record
retains attribution and identity hashes. The field record does not embed the
source payload, derived CUBE or runtime, and the package does not establish dependency
availability, redistribution rights or scientific suitability. Preserve the
dataset notice and citation alongside any shared adapted data.
