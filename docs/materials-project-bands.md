# Inspect a Materials Project band slice

Use this opt-in [SDK reader](../packages/sdk/src/materials-project-bands.mjs)
for a small, authorized, plain JSON export. It has no provider credentials
or network access. It accepts the normalized format below. Raw archives,
Python objects and provider-specific object reconstruction are outside its scope.

The [Materials Project AWS guide](https://docs.materialsproject.org/downloading-data/aws-opendata)
lists separate parsed band-structure and DOS collections. The
[AWS registry](https://registry.opendata.aws/materials-project/) links to the
provider's terms. Check rights and attribution for the specific task and
use before exporting. Keep a source record and independent receipt for the
exact export. A hash alone cannot verify rights or authenticate a calculation.

## Pick one calculation

Use a single material, task, structure and method per export. Keep the
original spin and k-point order, including repeated path endpoints. Identify
the correct task from the property's provenance. The material ID alone
cannot select a calculation. Keep line and uniform sampling separate as
described in the [electronic-structure methodology](https://docs.materialsproject.org/methodology/materials-methodology/electronic-structure).
Keep mp-149 separate from the registered 39 JARVIS reference points.

Copy both identifiers exactly, including any leading padding. The
[Materials Project identifier guide](https://docs.materialsproject.org/data-production/identifiers)
explains why the calculation with the same numeric label as silicon
can be unrelated to its current properties. Both fields accept legacy
`mp-` plus a positive integer of up to 12 digits. For alphabetic IDs the
material still takes `mp-` and the [task ID](https://materialsproject.github.io/emmet/_reference/emmet.core.types.typing.format_task_id.html)
uses bare letters. The reader accepts one to eight lowercase letters
representing a nonzero ID. It checks syntax only. Replacing a pinned
spelling with an equivalent shorter one requires a new receipt.

```js
const result = await inspectMaterialsProjectBands({
  expected: { materialId, taskId, structureSHA256, exportSHA256,
    methodSHA256, sourceSHA256, rightsSHA256 },
  sourceText,
  selection: { spin: 'nonpolarized', bandIndex: 0, kIndex: 1, siteId, orbital }
}, signal);
```

Supply any of the three optional method, source and rights digests from
independently retained records. Each supplied digest must match the slice
even after a new export digest is calculated. A mismatch returns
`STALE_SELECTION`. Omit unavailable pins. A match checks consistency only,
so `sourceVerified` and `rightsVerified` remain false.

The serialized entry is `dispatchMaterialsProjectBandsAgent(text, signal)`.
Send `protocolVersion` 1, a `requestId`, method
`catalogue.materials-project-bands` and the same request as the sole item
in `arguments`. The [test](../tests/materials-project-bands.test.mjs)
constructs an example with deliberately artificial values.

## Export fields

Supply the exact UTF-8 JSON as `sourceText`. Compare its SHA-256 with the
expected digest kept outside the export. The compact request and parsed
document each have a 1 MiB limit and a 50,000-node limit. Use small slices.
Keep the source offset or index map in the independent method record.

* Use schema `mp-projected-band-slice@1`, `materialId` and `taskId` as
  described above. Include `structureSHA256` for the ordered source structure,
  `methodSHA256` for the method and axis record, `sourceSHA256` for the
  original data and `rightsSHA256` for the rights record.
* Set `sampling` to `line` or `uniform`. Use `coordinateConvention`
  `fractional-reciprocal-includes-2pi`, `energyUnit` eV and an explicit
  `energyZero` identifier. Keep `kpoints` as ordered fractional triples.
* Follow the [pymatgen axis convention](https://pymatgen.org/pymatgen.electronic_structure.html).
  Per channel, `bands` has axes [band, k point] and `projections` has axes
  [band, k point, orbital, ion]. Supply unique ordered `siteIds` and
  `orbitals`. Indices are zero-based within this export. Limits are 256 bands,
  1024 points, 32 orbital labels and 256 sites, subject to the smaller byte
  and node limits. For energy-only inspection set `projections`, `orbitals`
  and both requested labels to null. Never substitute element totals for ions.
* Set `spin` to `nonpolarized` for channel key 1 alone. For `collinear`
  supply both 1 and -1 and select `up` or `down`. Spinor projections
  need a different convention.

## Compare two original entries

For a projected selection, optionally supply `expected.sourceChecks` with
exactly two independently transcribed entries for the chosen spin, band and
point. Use the slice index map to translate the original positions. For example,
these synthetic rows check opposite off-diagonal entries of a two-site,
two-orbital table with site order site-1, site-2 and orbital order s, px.

```json
[
  {"siteId":"site-1","orbital":"px","siteIndex":0,"orbitalIndex":1,"energyEV":4,"rawValue":0.2},
  {"siteId":"site-2","orbital":"s","siteIndex":1,"orbitalIndex":0,"energyEV":4,"rawValue":0.5}
]
```

Include the selected entry and one different raw value. The SDK and agent
compare labels, indices, energy and raw weights exactly. They return
`matchedSourceChecks` on agreement. An inconsistent entry withholds the
selection. This checks two supplied values only. Independent custody and
the ordering of other entries still require source review.

The result retains the supplied energy and raw projection. Overlapping
projections need not sum to one. Missing weight, charge density, transport,
current and structural correspondence to other sources remain unresolved.
The reader checks array shape and the declared pins. It cannot detect
mislabelled equal-size axes or validate the physics of a supplied export.
