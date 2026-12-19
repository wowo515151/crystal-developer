# NIST SRM 3451 Seebeck reference

The documentary reference in `packages/data/src/nist-srm3451-reference.ts` preserves the 32 rows of Table 1 of the NIST SRM 3451 certificate issued 17 March 2021. The original certificate is dated 13 October 2011. The PDF at https://tsapps.nist.gov/srmext/certificates/3451.pdf was reviewed with SHA-256 `eea5776af218cd2c95aeffcf3bb3c865fbd5e5c86604428ad16eaa7cf0a2ffbf`.

The certified values describe a batch mean of n-type, Te-rich nonstoichiometric bismuth telluride. Ten artifacts produced 15 measurement datasets using differential steady-state DC measurements under vacuum. Certification is conditional on the specified handling and storage and expires 1 September 2031. The nominal range is 10–390 K, while the table includes a 391 K point.

Each row retains the printed temperature, Seebeck coefficient, type A and B uncertainties, combined standard uncertainty, expanded uncertainty and coefficient of variation. Expanded uncertainty uses coverage factor 2 under the stated normal assumption. At 240.52 K the printed combined and expanded values are inconsistent with the certificate's stated calculation. The positive printed variation values also differ in sign from the literal signed formula in the footnote. These values remain unchanged.

The exact-knot inspector accepts the printed temperature string. It does not interpolate or extrapolate. Project records are bound to the current project and checked against the reviewed source content on readback. A portable copy retains the record and its binding when reopened with the same project identity. The reference cannot issue native thermoelectric transport tokens. Individual specimen identity, crystallographic direction and tensor convention remain unknown. No electrical or thermal conductivity, ZT, device performance or model validation is supplied.

## Attribution and use

National Institute of Standards and Technology, U.S. Department of Commerce, SRM 3451, certificate issued 17 March 2021. The table was transcribed to JSON-compatible decimal strings on 19 December 2026. The source values were unchanged.

NIST's [data terms](https://www.nist.gov/open/license) and [copyright notices](https://www.nist.gov/copyrights-disclaimers) distinguish NIST employee works from separately protected Standard Reference Data and third-party works. NIST data are provided AS IS without warranty, and NIST disclaims liability for use or results. Foreign rights and third-party rights may apply. Preserve the applicable acknowledgment and identify modifications. No NIST endorsement is implied.
