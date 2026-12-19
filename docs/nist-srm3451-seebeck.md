# NIST SRM 3451 Seebeck reference

The documentary reference in `packages/data/src/nist-srm3451-reference.ts` preserves the 32 rows of Table 1 of the NIST SRM 3451 certificate issued 17 March 2021. The original certificate is dated 13 October 2011. The PDF at https://tsapps.nist.gov/srmext/certificates/3451.pdf was reviewed with SHA-256 `eea5776af218cd2c95aeffcf3bb3c865fbd5e5c86604428ad16eaa7cf0a2ffbf`.

The certified values describe a batch mean of n-type, Te-rich nonstoichiometric bismuth telluride. Ten artifacts produced 15 measurement datasets using differential steady-state DC measurements under vacuum. Certification is conditional on the specified handling and storage and expires 1 September 2031. The nominal range is 10–390 K, while the table includes a 391 K point.

Each row retains the printed temperature, Seebeck coefficient, type A and B uncertainties, combined standard uncertainty, expanded uncertainty and coefficient of variation. Expanded uncertainty uses coverage factor 2 under the stated normal assumption. At 240.52 K the printed combined and expanded values are inconsistent with the certificate's stated calculation. The positive printed variation values also differ in sign from the literal signed formula in the footnote. These values remain unchanged.

The exact-knot inspector accepts the printed temperature string. It does not interpolate or extrapolate. Project records are bound to the current project and checked against the reviewed source content on readback. A portable copy retains the record and its binding when reopened with the same project identity. The reference cannot issue native thermoelectric transport tokens. Individual specimen identity, crystallographic direction and tensor convention remain unknown. No electrical or thermal conductivity, ZT, device performance or model validation is supplied.

## Attribution and use

National Institute of Standards and Technology, U.S. Department of Commerce, SRM 3451, certificate issued 17 March 2021. The table was transcribed to JSON-compatible decimal strings on 19 December 2026. The source values were unchanged.

NIST's [data terms](https://www.nist.gov/open/license) and [copyright notices](https://www.nist.gov/copyrights-disclaimers) distinguish NIST employee works from separately protected Standard Reference Data and third-party works. NIST data are provided AS IS without warranty, and NIST disclaims liability for use or results. Foreign rights and third-party rights may apply. Preserve the applicable acknowledgment and identify modifications. No NIST endorsement is implied.

## Certificate calibration interpolation

The separate `nist-srm3451-calibration.ts` profile, version 1, evaluates the source's fourth-order fit about 295 K. It uses the printed coefficients without refitting. The accepted interval is 10.09–390 K. The 391 K table row remains available as documentary evidence and can supply the nearest reported uncertainty for an in-range query. Equal-distance ties select the lower temperature.

The returned uncertainty is the certificate's approximate nearby expanded uncertainty, with coverage factor 2. It carries the source knot and caveats. It does not establish a fit-error distribution. The 240.52 K inconsistency and coefficient-of-variation convention remain visible. Checks compare the direct source expression with Horner evaluation and compare the 31 in-range source table values with their printed expanded uncertainties. These are consistency checks against the source used to fit the curve.

The method was transcribed on 19 December 2026. It creates no native transport token or ZT, device, or new-material prediction.

# Version 2 transport reference

`sealNistTransportReferenceV2` binds the unchanged documentary record and its exact
SI-converted table to a project. The native V2 authority verifies the source and
issues an authority-local reference token for exact-knot inspection only. The
original decimal strings, batch identity, per-point uncertainties, coverage and
source caveats remain in the record. Conversion to V/K is a unit conversion;
the 391 K table entry remains flagged outside the nominal title range.

These tokens cannot enter the V1 matched thermoelectric calculation. The
reference does not establish an individual specimen, direction, conductivity,
thermal conductivity, ZT or independent model validation. Save records through
project authored records and verify them with `resolveNistTransportReferencesV2`
after reopening. The existing certificate-fit and documentary schemas remain
unchanged.

## Numerical comparison

The existing native scientific import accepts a bounded JSON envelope with
`schema: 1`, `kind: 'nist-seebeck-measurement'`, `id`, `version`,
`origin: 'synthetic-fixture'`, `referenceBindingSHA256` and `rows`. Each row
contains `temperature`, `value` and `uncertainty`, each a `{ value, unit }`
quantity or null. The reference must already be saved in the same project.
Use `importScientificRecord` with the current project revision, then
`compareExperiment` with the measurement ID and version. The comparison returns
pages of exact-knot results and aggregate MAE and RMSE in V/K. Residuals are
observed minus reference. Duplicate temperatures are ambiguous and excluded.
Missing temperatures or values and unmatched temperatures remain explicit.

The comparison preserves the reference's reported pointwise uncertainties and
source caveats. It makes no significance, calibration, specimen-identity or
device claim. The imported fixture remains unreviewed and quarantined. The
in-process test does not qualify browser file transfer.

For the candidate native R1 profile, `studies.compareNistSeebeck` reads the
same saved comparison through the script SDK. The host/agent equivalent is
`compareNistSeebeckReference`. Both require the active project ID and revision,
the measurement and reference binding hashes, and an offset and limit of at
most 20 rows. The operation revalidates both records and returns the same
numerical results without changing project bytes. Global availability remains
unavailable until separately qualified. The trusted Node test realm does not
qualify guest isolation, the browser or the semantic compiler.

## Saved comparison example

The [example](../examples/nist-seebeck-comparison.ts) reads the existing
`studies.compareNistSeebeck` capability in pages of at most 20. It writes a
32-row immutable table and JSON summary through `output.table` and
`output.json`. The table is an authored projection of the returned points,
with project, method and binding identities on each row. The summary retains
source metadata, counts, uncertainty limitations and the signed
observed-minus-reference definition. Source flags remain on each reference row.

Use a project containing the V2 reference and an imported synthetic
measurement. The existing `importScientificRecord` accepts the bounded
synthetic envelope described above. Obtain `projectId` and `expectedRevision`
from the saved project, the measurement binding from its authored measurement
record, and the reference binding from the V2 reference record. Supply these
as `inputs.nistComparison` in the run's captured input snapshot. The SDK
bootstrap exposes that input as the deeply frozen `ctx.inputsSnapshot`.
The native generated `StudyContext` declares it as readonly JSON, and the
example validates the selector fields before use. The historical generator
template has the same declaration in source. This does not activate the
production profile or qualify the historical generator or semantic compiler.

~~~json
{
  "nistComparison": {
    "projectId": "project:your-saved-project",
    "expectedRevision": 1,
    "measurementBindingSHA256": "replace-with-saved-measurement-sha256",
    "referenceBindingSHA256": "replace-with-saved-reference-sha256"
  }
}
~~~

Replace every placeholder and use the final saved revision, including any
revision created while saving inputs. The selectors must describe the same
project revision when the run reads them. An intervening edit requires fresh
selectors. The example only supports the 32-knot reference comparison.

The focused native check is
`node --test --test-concurrency=1 tests/native-nist-comparison-example.test.mjs`.
It creates a labelled synthetic fixture, reopens a same-ID portable project,
executes the exact example with the native SDK/broker, and reads immutable
artifacts after cleanup. Its independent alternating offsets are +1 and -2 uV/K,
giving MAE 1.5 uV/K and RMSE sqrt(2.5) uV/K, checked within 1e-18 V/K.
The test uses genuine native-generated validators, Node syntax stripping and
a trusted VM with the type-only header adapted. It does not qualify semantic
TypeScript checking, QuickJS, browser isolation or rendering. The comparison
does not establish calibration, significance, physical identity or interpolation.
