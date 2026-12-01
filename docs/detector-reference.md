# Primary detector response reference proposal

This bounded preparation proposes a response-only reference for CD-061. It does
not admit a source, qualify a detector, complete CD-061/CD-062 or enable a public
model. Existing detector, spectral, authority and SDK code is unchanged.

Primary-text review through SearchService on 2026-12-01 confirmed the following
two pairs in Figure 2f's discussion, both at −2 V, in [Liu and coauthors,
Nature Communications 14, 5352 (2023)](https://www.nature.com/articles/s41467-023-40620-3),
DOI 10.1038/s41467-023-40620-3. The same primary page associates the article with
[CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), subject to credited
third-party exclusions. No figure or supplement is copied or digitized.

| Wavelength | Reported EQE | Reported response | SI conversion from reported EQE |
| --- | --- | --- | --- |
| 620 nm | 76.6% | 0.38 A/W | 0.3830488126725887593 A/W |
| 970 nm | 43.4% | 0.34 A/W | 0.3395432686745271117 A/W |

The paper's main noise discussion uses −1 V, so it cannot supply these −2 V
response points' noise. Its stated 0.5 Hz electrical bandwidth has unresolved
spectral/RMS/ENBW meaning for this reference. Temperature, optical orientation,
applicable device-area association and experimental uncertainty are not admitted.
No NEP, detectivity, speed or complete context-matched benchmark follows.

## Hosted source proposal

`detector-pipeline/source.json` deliberately has no expected source hash. The
manual default-branch workflow first runs strict TypeScript and first-party
checks, then fetches only the exact official HTTPS HTML URL above with redirects
forbidden, normal TLS verification, a 30-second request/body deadline per attempt and a 4 MiB
cap. It verifies UTF-8 HTML, the canonical URL and DOI metadata, two ordered
response tuples in one associated paragraph, a same-document license notice and
the conflicting noise/bandwidth contexts. Script/style/template/comment content
cannot supply the checked facts; nothing executes and links are not followed.
This narrow inert inspection is not a general HTML parser or automated legal
decision. Publisher challenge/error pages fail; there is no access-control bypass
or substitute source.

Redirect responses are observed manually and refused without following their
location. Diagnostics retain only HTTP status, exact-URL equality and a location
digest. Failed transports retain only a closed error-code category, never a URL,
exception message or certificate bypass.

The existing publication transport permits at most four attempts for HTTP 429,
502, 503 or 504, with 1, 2 and 4 second backoffs. It never retries content,
identity, rights or numeric inspection failures.

Complete decoded HTTP entity bytes are hashed only on the hosted runner and
kept only in memory. The retrieval timestamp follows complete body reading.
Raw HTML and paragraph text are never artifacts. The report contains fixed
metadata/hashes/codes; `pin-proposal.json` adds the two numeric tuples, conditional
native comparisons, attribution and rights association. Source and first-party
file hashes bind the proposal. Parent review/adoption of those actual observed
bytes is a separate decision; a successful proposal run grants no authority.

## Native calculation and limits

The checker calls the existing `normalizeSpectrum`, `prepareDetector` and
`spectralResponsivity` implementations. The source context first retains unknown
temperature/orientation, and actual native sampling abstains. To exercise the
formula, a separate explicitly conditional software scenario declares 300 K, an
unmeasured orientation, the no-gain profile, vacuum wavelength convention, unused
0..1 W power range and unused 0..1 Hz electrical band. These are test declarations,
not reported device measurements or verified linearity/frequency ranges. Area,
thickness and ENBW remain null, electrical response unverified. The two reported
knots use no interpolation or extension. No physical conclusion depends on the
dummy scenario values; missing context is not promoted to a measured benchmark.

An independent first-party Python Decimal calculation uses 50 digits and exact
SI q, h and c for `R=EQE*q*lambda/(h*c)`. Native binary64 results must match within
`2e-12` relative arithmetic tolerance. A separate absolute `0.005 A/W` comparison
tests agreement with the reported two-decimal display; it is not experimental
uncertainty. Experimental uncertainty and numerical error certification remain
unknown. Reciprocal-axis sampling must preserve the reported EQE knots without a
density Jacobian; unsupported intermediate/outside points stay unknown. Actual
native tests reject the −1 V noise join, forged tokens and source-binding changes,
and retain the response-time abstention.

Six inert parser groups and eight native groups form the prepared 14-check hosted
gate. Local first-party checks may run the synthetic parser fixtures, native
arithmetic and `python -I -B detector-pipeline/oracles.py --check`; they do not fetch
the paper, install dependencies or establish strict hosted success. The workflow
uses existing pinned official actions and reviewed dependencies with lifecycle
hooks disabled. It uploads exactly the metadata report and optional numeric pin
proposal. Actual source hash, hosted results and parent adoption remain pending.
