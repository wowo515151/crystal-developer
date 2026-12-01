# LASP AM0 spectrum metadata preparation

The original NetCDF path is retained as inspection history. Its hosted runs
stopped on MIME or classic-format magic checks without numerical decoding.
Active source review proceeded through the publisher's documented
[CSV export](solar-spectrum-lasp-csv.md), whose exact identity, rights and grid
are now separately pinned. No repeated NetCDF acquisition is planned.

This is a metadata-only source proposal, not a spectrum adoption or scientific
calculation. The rejected NLR G173 source remains disabled. This independently
constructed LASP product is not a mirror, substitute license or renamed G173.

The publisher's [Full Spectrum Extension dataset page](https://lasp.colorado.edu/lisird/data/tsis1_hsrs_binned_fs)
and its Acknowledgments explicitly identify the dataset as CC BY 4.0. The version-2
asset linked there is `binned_fs_hybrid_reference_spectrum_c2022-11-30_with_unc.nc`.
Primary metadata describe a 1 nm binned, approximately 4 MB NetCDF product spanning
115–200000 nm, representative of solar-minimum extraterrestrial irradiance.
It includes observations and theoretical extension; it is not all measured data.
The linked [Coddington et al. paper](https://doi.org/10.1029/2022EA002637) describes
its construction. Publisher metadata do not substitute for actual file inspection.

Retain attribution to Coddington et al. (2023), the exact product/version, LASP and
LISIRD, supplied notices, the [CC BY 4.0 license](https://creativecommons.org/licenses/by/4.0/)
and modification descriptions. No endorsement is implied. The [legal code](https://creativecommons.org/licenses/by/4.0/legalcode.en)
contains warranty/liability disclaimers; it does not impose the rejected NLR
indemnity obligation. File-specific conflicting or unknown rights stop review;
publisher metadata cannot override those notices. No article figures or unrelated
upstream files are acquired or relicensed here.

## Metadata-only execution

The new manual default-branch workflow uses the existing reviewed preinstalled
Python 3.12.3 binary/image guard, no package install, read-only contents authority,
immutable action pins and disabled checkout credentials. It requires the existing
hosted-authorization variable. Tests are first-party synthetic byte fixtures.
Importing the inspector never starts acquisition. Arguments and alternate URLs
are unsupported. Acquisition occurs only in the guarded hosted entry point.

Only the exact HTTPS publisher-linked asset is accepted. Default CA/hostname
validation remains enabled, environment proxies are disabled, redirects are not
followed, and an unreviewed redirect produces only bounded destination metadata
without its query. HTTP status, media type, identity encoding, declared and actual
lengths are checked. Download size is capped at 16 MiB. Raw bytes exist only in
hosted memory and are released; no raw temporary file, archive or data artifact
is created. Timeouts are 30 seconds per transport operation and 15 minutes for the
job. Actual first-observed byte size/SHA256 remain a proposal with null source pins.

CDF-1 and CDF-2 headers are inspected with stdlib `struct` against the primary
[Unidata format specification](https://docs.unidata.ucar.edu/netcdf-c/current/file_format_specifications.html).
Bounds cover header bytes, list/attribute counts, names, ranks, dimensions and
attribute sizes. Header padding, unique names, type/dimension references, vsize,
aligned offsets, fixed/record overlaps and file extents are checked, including
the single byte/char/short record padding exception. Indeterminate streaming
record counts are explicitly unsupported. No variable ordinate is decoded.
Known HDF5 magic does not prove NetCDF-4; HDF5, CDF-5 and unknown formats stop with
format-review metadata, without introducing a parser dependency.

The JSON report retains safe token names, shapes/types/offsets/vsize, short unit
labels and complete bounded raw/header attribute hashes and counts. Exact standard
CC BY 4.0 identifiers are classified with a fixed license ID; their source text is
not emitted. All other legal notices, other prose and numeric attribute values
remain hashes/counts only. An embedded license marker cannot authorize emitting
arbitrary prose or code. Unknown legal notices retain their full byte hash/count
and safe header shape, then stop with review required; no notice is truncated
into a falsely complete quotation. Missing, conflicting or unsupported file rights
stop the proposal before any numerical interpretation.
Names and units outside the narrow metadata profile also require review.
There is no evaluation, compiler, remote URL supplied by data, or code execution.
Failures use fixed stages/codes, never exception messages, stack or response bodies.
Only `solar-spectrum-lasp-evidence/report.json` (at most 256 KiB) is uploaded.

## Scientific and resource limits

Every receipt says proposed, unadopted and metadata-only. AM0 must remain named;
neither AM1.5G standard conditions nor stock pymatgen/published-G173 parity follows.
No actual reference efficiency, trained model, public R2 activation or CD-058
acceptance is supplied. Native's current 4096-sample profile is unchanged. The
roughly 200000 source bins are a later measured memory/integration design issue,
not permission to discard tails, silently thin data, renormalize to 1000 W/m2 or
declare a missing tail zero. A future compact projection needs explicit units,
bin semantics, full-reference incident-power accounting and convergence evidence.

Thirty-nine first-party tests cover classic header metadata without variable reads, CDF-2,
record layouts, legal-notice hashing/withholding, malformed/bounded metadata,
TLS/proxy/redirect and HTTP profiles, and the workflow/report boundary. Run only
the synthetic tests locally with Python isolated mode; actual source bytes,
header identity, rights and hashes require a separately reviewed hosted result.

Transport failures retain `httpResponse` before MIME rejection: status, header
count, a closed lowercase MIME token of at most 128 characters when representable,
and header length/hash and parameter-presence metadata. Header parameters, malformed
header text and response bodies are never emitted. Missing or unsupported header
shapes stay explicit. Run46674357043 observed HTTP200 and exact `text/plain` at
the sole reviewed publisher endpoint. That exact header now additionally requires
the first four response bytes to be CDF-1 or CDF-2 magic before the remaining
bounded file is read. Other URLs, HTML/prose/code, header parameters and unsupported
formats cannot use this exception. TLS, redirects, size limits and full header
validation remain unchanged; a MIME label alone grants no data or execution trust.
`datasetVersion` is the publisher's numeric version 2; `assetVersion` separately
records the filename's `c2022-11-30` version.
