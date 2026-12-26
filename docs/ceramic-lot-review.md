# Can the four measurements describe this ceramic lot?

Use `reviewCeramicLots({schemaVersion: 1, candidates})` in
`packages/sdk/src/ceramic-lot-review-native.mjs`. Pass the same single
argument to `dispatchCeramicLotAgent` in the adjacent agent module, within
`{protocolVersion:1, method:"materials.ceramicLots.review", requestId, arguments:[request]}`
as JSON text. The reader works offline on supplied declarations.

## Reading a row

Each selection has an independent identifier. Its status is either
`withheld` or `ready-for-human-review`. The latter means the declared
records fit together for human inspection only. The source identifier,
original specimen identity, test conditions and reported method version
travel with the metric. Use the input index and selection ID to recover its
original records. The intake never fills a missing value from another row,
orders materials by a score, computes a modulus, derives a density, or
estimates strength. It does not change the existing structural screen.

A row has exactly `selectionId`, `selection` and `measurements`.

- In `selection.identity`, set materialId, compositionId, phaseId, specimenId,
  lotId, grade, routeId, shape, orientation and texture independently. Use
  stable IDs that resolve to the actual formulation and full process record.
  A firing temperature is part of route history. It cannot fill a missing
  measurement temperature.
- In `selection.conditions`, supply temperature in K, pressure in Pa, form,
  direction and tensorConvention. Each numeric condition uses {value, unit}.
  In `selection.methods`, give independent measurementMethod names for
  strength, modulus, density and porosity. Declare the exact measured total
  pore fraction as `totalPorosityFraction` on [0,1). Enter the calibration
  source snapshot digests as `calibrationSHA256`. Missing exclusions withhold
  review. A different hash does not prove a different laboratory.
- In `measurements`, provide strength (flexural_strength), modulus
  (elastic_modulus), density (density) and porosity (total_porosity).
  Use null for missing data. Each supplied slot requires its own `binding`
  with the ten observed identity fields, a native PropertyRecord named
  `record`, `temperatureBasis`, `relationship` and `densityBasis`.
  A match requires 'measured', 'held-out' and, only for density,
  'measured-bulk-specimen' (null for the others). The total porosity
  observation must use unit '1' and agree with the declared fraction. The
  other units must be compatible with Pa or kg/m3 as appropriate. This
  intake requires positive scalar strength, modulus and density. Strength
  and modulus require matching direction and convention. Scalar porosity
  and density may omit axes, but declared axes must match.
- The owned record validator and applicability checks require a matching
  specimen, exact phase, compatible conditions, tested or reviewed experimental
  sources and reported source-linked uncertainty. Conflicting snapshots for
  one source ID, reused observation IDs, undeclared methods, declared derived
  inputs and overlap with the calibration snapshots stop the review.
  Caller-supplied labels, reference relationships, identities, licences and
  digests remain assertions. No source authenticity or licence was checked.

## Why a retained reference stays open

The [alumina review](independent-alumina-reference.md) distinguishes 1200 °C
firing from an unspecified room-temperature measurement. Open porosity
37.9% cannot replace total porosity 38.8%. An assumed 20 °C coordinate,
unidentified texture, an unlinked specimen or the separate pressure series
at 22 °C cannot complete that observation. Munro's fitted uncertainty cannot
supply missing specimen uncertainty. The [AlN study metadata](../packages/applications/data/aln-duarte-2021.json)
uses same-study comparison examples for a thermal model. They provide no
independent flexural-strength or bulk-density evidence. These retained
references are held when their DOI is present in a DOI, URL or record text.
Omitting or disguising a DOI never authenticates a different source.

## Bounds and examples

Supply 1–16 unique selection IDs in order. Invalid candidate data with a
valid ID stays as a withheld row. Duplicate or missing selection IDs, unsafe
JSON, cancellation and wire limits stop the request. The native payload is
bounded to 512 KiB, the response value to 256 KiB. Neither is a browser timing
or memory guarantee. See [the synthetic intake fixture](../tests/ceramic-lot-review.test.mjs)
for a complete declaration and adversarial rows. The control uses invented
records with simulated provenance labels to exercise the software contract.
It does not reproduce a measurement or grant qualification.
