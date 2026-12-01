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
Conversion overflow/underflow and below-zero SI absolute temperatures are rejected.
Identity conversion returns an independent frozen copy with the exact input
number, avoiding offset addition/subtraction and its rounding loss.

Temperature definitions have a closed native `referenceScale`: `SI` for ordinary
`K`, `degC`, `delta_K` and `delta_degC`; `IPTS-1948` for the source-coordinate
units `degC_IPTS1948` and `delta_degC_IPTS1948`. Historical units support identity
only. Their internal scale/offset describe their own coordinates, not an SI
mapping or a modern absolute-zero test. Conversion between historical and modern
groups is unsupported in either direction, for both scalars and intervals.
No correction model is implemented, including any ITS-90 correction.

This boundary preserves the raw2051 and reported maximum-error interval ±6 in
the adopted [Schneider/McDaniel NBS reference](https://doi.org/10.6028/jres.071A.038),
article page317 and pages331–332, on its stated IPTS-1948 scale. The exact adopted
PDF SHA256 is `50d1c008aa9666ca41e2a93aca5611f2a2a12c602d66da804f91b7690cf1f7a3`
in `reference-pipeline/adopted-pins.json`. These numbers do not establish a native
phase/specimen binding, general applicability, modern Kelvin value, standard
deviation or confidence level. The regression using those numbers is explicitly
synthetic, with synthetic subject/context/provenance; actual source qualification
is a separate native mapping.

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
Different temperature reference groups return unknown for the requested property
unit and for every numeric temperature condition, even if dimensions or raw
numbers agree. Same historical units and all matching required conditions may be
applicable within the same qualified record. Scale authority comes from the unit
definition; an extra `temperatureScale` field is refused, and limitation prose
cannot authorize a correction or override a mismatch.

Provenance keeps origin, extraction, review and phase match separate. Scientific
origins require source links; derived records require input identities, and
record method/version must match provenance. Reported asymmetric uncertainty
links sources and uses interval units; model intervals identify model/version,
inputs and point-estimate coverage. Unknown uncertainty contains reasons, never
an invented zero-width interval. A financial low/base/high scenario is refused
as an uncertainty kind. `retainPropertyObservations` preserves every differing
record and origin without averaging, suppression or evidence preference.
Metadata validation does not establish source truth or model quality.
Reported temperature uncertainty must use a difference unit in the record's
reference-scale group: historical ±6 cannot be relabeled `delta_K` or modern
`delta_degC`, and modern intervals cannot be relabeled historical.

Limits are2MiB/40,000 JSON nodes/depth20,4096 curve samples, four tensor axes
and one million tensor components,1024 observations, and bounded strings/lists.
`node scripts/check-properties.mjs` performs strict semantic checks and47
synthetic conformance cases on the authorized hosted runner, retaining only
`properties-evidence/report.json`. It dynamically imports TypeScript and the
hosted generated validator only after hosted/root-extension guards. The47 cases
include the prior39 and eight new historical/identity groups; this candidate's
new full-suite verification remains pending until its hosted run succeeds.
Local checks for this extension cover only first-party conversions, syntax and
case enumeration, without provenance substitutes or dependency execution.
Reports retain case names, counts, codes, source hashes and safe repository-relative
diagnostic positions. They omit returned scientific values, raw compiler messages,
arbitrary exception messages and stacks.

Hosted run **46648224195** passed all **47** actual native property cases, including the additive historical IPTS-1948 boundaries, with zero strict diagnostics. All fourteen affected scientific-core areas passed. The [verified receipt](verification/historical-unit-native-20261201.json) binds the exact metadata baseline and source hashes; no modern-scale correction or real-data applicability is inferred.
