# Accepted CD-061 response reference

The owner accepted this narrowly scoped response-conversion reference on 2026-12-01. NCBI run **46710827781** retrieved the source-bound CC BY 4.0 article representation (94,364 bytes; SHA-256 `387db9f589602ef3a7d2e92a6ff1cd7a7727dbd4d2e7528693913132b4923878`) and passed 29 checks: 6 inert HTML, 15 XML and 8 native response checks, with zero type diagnostics. The [verified receipt](verification/detector-response-reference-20261201.json) and [retained response metadata](../detector-reference/liu-2023-response.json) record the accepted evidence. This accepts only two response conversions for CD-061; it does not qualify a full device, complete CD-062, or activate public R2.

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

## Earlier hosted source proposal and failed publisher attempt

The proposal acquisition policy `detector-pipeline/source.json` retains an unknown expected source hash; the separately retained response reference binds the reviewed representation hash. The publisher-HTML attempt, hosted run `46696440315`, failed on HTTP 303. That failure remains part of the history; its redirect was not followed and no publisher-body hash was adopted.

The earlier proposal explicitly selected a separate primary-article representation:
the fixed official [Europe PMC fullTextXML API URL](https://www.ebi.ac.uk/europepmc/webservices/rest/PMC10475073/fullTextXML).
This is a reviewed source choice, not an automatic fallback or caller-supplied
URL. The [official service documentation](https://dev.europepmc.org/RestfulWebService)
and its [reference guide](https://dev.europepmc.org/docs/EBI_Europe_PMC_Web_Service_Reference.pdf)
describe public open-access full-text XML retrieval. SearchService review of
[PubMed 37660051](https://pubmed.ncbi.nlm.nih.gov/37660051/) independently linked
the exact DOI, title and 2023 journal citation to PMCID PMC10475073. The readable
[primary PMC article](https://pmc.ncbi.nlm.nih.gov/articles/PMC10475073/) retained
the body and CC BY 4.0 notice. A direct documentation-page fetch returned 403;
that response was not bypassed. No authentication or access-control workaround
is used.

The manual default-branch workflow first runs strict TypeScript and first-party
checks, then fetches only that fixed official HTTPS JATS URL with redirects
refused, normal TLS verification, a 30-second request/body deadline per attempt
and a 4 MiB cap. It accepts only UTF-8 application/xml or text/xml and checks the
primary article's own DOI, PMCID, PMID, exact title, journal, year, volume and
article location. The license and credited-third-party exclusions must be in
that article's front-matter permissions. Two ordered response pairs must occur
in the same body paragraph at −2 V; the noise and bandwidth context checks remain.
References, figures, supplements and embedded code cannot supply these facts.

The new stdlib-only inspector receives the memory buffer over stdin. It rejects
ENTITY declarations, internal DTD subsets, unsupported doctypes, processing
instructions and XInclude. A validated standard external JATS PUBLIC doctype is
removed before `ElementTree.fromstring`; it is never fetched. The original
complete representation is hashed before this inspection, without rewriting
the source pin. UTF-8, byte, markup-count, tree-depth, node and paragraph limits
bound parsing. Nothing executes, resources/links are not opened, and source
equations never override SI definitions. This narrow inspection is not a general
XML parser framework or automated legal decision. Error/challenge pages fail.

Redirect responses are observed manually and refused without following their
location. Diagnostics retain only HTTP status, exact-URL equality and a location
digest. Failed transports retain only a closed error-code category, never a URL,
exception message or certificate bypass.

The existing publication transport permits at most four attempts for HTTP 429,
502, 503 or 504, with 1, 2 and 4 second backoffs. It never retries content,
identity, rights or numeric inspection failures.

Complete decoded HTTP entity bytes are hashed only on the hosted runner and
kept only in memory. The retrieval timestamp follows complete body reading.
Raw XML/HTML and paragraph text are never artifacts. The report contains fixed
metadata/hashes/codes; `pin-proposal.json` adds the two numeric tuples, conditional
native comparisons, attribution, primary identity, rights association and failed
retrieval history. The XML hash identifies that representation, not unseen Nature
HTML bytes. Source and first-party file hashes bind the proposal. Parent
review/adoption of those actual observed bytes is a separate decision; a
successful proposal run grants no authority.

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

Six retained inert HTML regression groups, twelve synthetic JATS security/identity
groups and the unchanged eight native groups form the prepared 26-check hosted
gate. The JATS tests include external-doctype no-resource-read observations,
pre-parse entity rejection, incorrect article identity/license/context and
size/depth bounds. Local first-party checks may run these synthetic fixtures, native
arithmetic and `python -I -B detector-pipeline/oracles.py --check`; they do not fetch
the paper, install dependencies or establish strict hosted success. The workflow
uses existing pinned official actions and reviewed dependencies with lifecycle
hooks disabled. It uploads exactly the metadata report and optional numeric pin
proposal. At that earlier proposal cutoff, the actual source hash, hosted result and parent adoption were pending. The later owner-reviewed receipt records the successful source retrieval and narrow CD-061 response-reference acceptance; the conditional software declarations below remain non-measurements.

## NCBI retrieval history and accepted representation

Europe PMC run `46702983438` timed out before response headers, and the single
unchanged retry `46708566223` returned HTTP 500. Neither supplied article bytes
or an adopted hash. The subsequent fixed source choice was the official NCBI PMC
[EFetch API](https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi?db=pmc&id=10475073&retmode=xml), using the documented PMC database and XML retrieval
parameters in [NCBI E-utilities](https://www.ncbi.nlm.nih.gov/sites/books/NBK25499/).
The later successful retrieval is recorded below. It is a fixed public source for the
identified open-access article, not a runtime fallback; no redirect or authentication
bypass was used.

The parser accepts a single complete article, optionally inside a plain
`pmc-articleset` collection. Duplicate articles, unexpected collection contents
and front-matter-only replies fail. Bounds apply to the entire tree, and the
source digest covers the complete original HTTP entity, including any wrapper.
All identity, article permissions, response-pair and mismatched-noise checks
remain required. At that earlier revision, two new collection fixtures made 14 XML checks and
28 potential total checks; the subsequent declaration fix added one more.

NCBI run `46710083789` returned HTTP200 and 94,364 bytes (SHA256
`387db9f589602ef3a7d2e92a6ff1cd7a7727dbd4d2e7528693913132b4923878`),
but the initial parser rejected its external DOCTYPE. No source was adopted.
The parser now discards a syntactically bounded external PUBLIC or SYSTEM
declaration for `article` or `pmc-articleset` before XML parsing, regardless of
the declaration URL. No DTD is fetched. Internal subsets/entities and unknown
roots still reject. A patched-open parser test proves collection declarations
never reach the XML parser or perform a resource read. Those parser changes brought the proposed gate to 15 XML checks and 29 total checks, including 6 HTML and 8 native checks. The later run passed that gate as recorded below.

The follow-up run `46710827781` passed all 29 checks (6 HTML, 15 XML and 8 native response checks) with zero strict diagnostics. Its 94,364-byte representation was reviewed for article identity, rights and the two −2 V response pairs. The [verified receipt](verification/detector-response-reference-20261201.json) supports the owner-accepted response-only CD-061 scope. Source temperature/orientation, −1 V noise/−2 V response association, ENBW, experimental uncertainty, speed and complete device qualification remain unknown; CD-062 and public R2 remain incomplete.

## Saved documentary response read

The opt-in native R1 profile exposes `ctx.studies.readLiuDetectorResponse(request)`
and the host equivalent `readLiuDetectorResponse(request)`. The default
availability remains unavailable. Use the active project's ID and revision and the
binding SHA-256 returned by `DetectorResponseReferenceSession.save`. The request
contains exactly `projectId`, `expectedRevision`, `bindingSHA256` and
`wavelengthNm` (a finite number from 1 to 1,000,000). Reads revalidate the
saved source binding and do not change project bytes.

At 620 and 970 nm the response includes the reported −2 V pairs. Other
wavelengths have no reported pair and are never interpolated. The returned
source retains attribution, rights and representation identity. The −1 V noise
facts cannot be joined to the response. Temperature, orientation, active area,
experimental uncertainty and ENBW remain unknown, so the native spectrum
abstains. This read provides no detector, speed, detectivity or device
qualification. Native SDK/host checks use controlled first-party contracts
and transport without establishing browser or production activation.
