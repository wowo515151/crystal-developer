# Native properties, units and evidence

CD-026 implements native internal records in `packages/core/src/properties.ts`.
Public Property DTO schemas and scientific SDK services remain a separate
contract/integration task; helper existence does not activate a capability.

`validatePropertyRecord(value, validators)` inspects bounded ordinary JSON before
reading fields, then uses the injected generated provenance validator and native
semantic checks. It returns an independent deeply frozen record. Scalar values
remain tagged known/missing/unknown/inapplicable. Sampled curves retain a strictly
increasing, typed axis and their missing samples; no interpolation or extrapolation
is performed by record validation. Tensor/field references retain dimensions,
component convention and a content hash; they are references, not authorization
to read an artifact. `scalarPropertyValue` returns unknown for curves or tensors.

The finite `physicalUnits` conversion registry defines dimensions, scales,
offsets and basis requirements. It supports length, mass, amount, absolute and
difference temperature, pressure, density, energy and energy per atom,
conductivity, Seebeck, thermal conductivity, frequency, number density, inverse
length and dimensionless values. Unsupported units/conversions are refused.
Amount and energy quantities require an explicit formula/reaction/reference
basis, preserved exactly by conversions. Energy per atom cannot become reaction
energy or money. Financial arithmetic is outside this adapter.

Unit equations were independently checked on 2026-12-01 using the primary
[NIST temperature definition](https://www.nist.gov/pml/owm/si-units-temperature)
and [NIST SP330 section4](https://www.nist.gov/pml/special-publication-330/sp-330-section-4).
Absolute Celsius conversion adds273.15K; temperature intervals have no offset.
The current defining conversion is1eV=1.602176634×10^-19J. Older rounded SP811
electronvolt tables are not used. Physical results use ordinary finite binary
numbers; this does not create exact measured quantities or exact stoichiometry.
Conversion overflow/underflow and below-zero absolute temperatures are rejected.

`propertyDefinitions` supplies eight initial dimensions and minimum condition
requirements: band gap, density, electrical/thermal conductivity, Seebeck,
elastic modulus, melting temperature and optical absorption coefficient. Adding
another property or dimension requires a deliberate registry extension.
`assessPropertyApplicability` compares exact subject identity, property,
dimension/reference basis, all declared/requested conditions and each property's
minimum context. Direction requires a coordinate/tensor convention. Missing
temperature, direction, doping, carrier data, sample form or measurement method
stays visible. Numerical context equality allows only1e-10 relative/1e-12
absolute unit-conversion tolerance; it does not model transfer between conditions.
Mismatches produce field-specific reasons. Different specimen/phase/form needs
a separately validated transfer model and a new derived record, never a generic
override flag. This core does not provide such a transfer model.

Provenance keeps origin, extraction, review and phase match separate. Scientific
origins require source links; derived records require input identities, and
record method/version must match provenance. Reported asymmetric uncertainty
links sources and uses interval units; model intervals identify model/version,
inputs and point-estimate coverage. Unknown uncertainty contains reasons, never
an invented zero-width interval. A financial low/base/high scenario is refused
as an uncertainty kind. `retainPropertyObservations` preserves every differing
record and origin without averaging, suppression or evidence preference.
Metadata validation does not establish source truth or model quality.

Limits are2MiB/40,000 JSON nodes/depth20,4096 curve samples, four tensor axes
and one million tensor components,1024 observations, and bounded strings/lists.
`node scripts/check-properties.mjs` performs strict semantic checks and39
synthetic conformance cases on the authorized hosted runner, retaining only
`properties-evidence/report.json`. It dynamically imports TypeScript and the
hosted generated validator only after hosted/root-extension guards. Local
first-party logic checks use trusted fixture provenance stubs and do not claim
generated-schema validation or third-party execution.
