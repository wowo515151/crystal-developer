# Official G173 numeric source proposal

This five-file controller prepares a data-only proposal, not an adopted spectrum,
scientific inference, SLME validation or public R2 activation. No dependency is
added. All local tests use hand-authored synthetic bytes and mocked transport;
the acquisition controller is run only on the explicitly authorized hosted runner.

The sole numeric acquisition URL is the exact link observed on the
[official NLR G173 page](https://www.nlr.gov/grid/solar-resource/spectra-am1.5):

`https://www.nlr.gov/media/docs/libraries/grid/zip/astmg173.zip?sfvrsn=1ef05e45_5`

The other request is the page's explicitly applicable
[NLR data disclaimer](https://www.nlr.gov/disclaimer). Neither the XLS alternative,
ASTM paid standard, SMARTS software nor a third-party mirror is acquired. Default
TLS certificate verification stays enabled and proxy inheritance is disabled.
The HTTP handler never follows a redirect automatically. It stops on every
unreviewed redirect before reading its body and emits only status, safe host/path,
query-presence and destination hash. A future exact reviewed HTTPS hop must remain
on `www.nlr.gov`, target the same named ZIP or disclaimer resource, and match a
literal from/to pair. It cannot expand into an arbitrary host/path. At most two
redirects/three responses are possible; loops fail. Signed queries are not exposed
in observation hints. Relative locations are resolved before exact comparison.

## Staged review

`spectrum-source.json` starts in
`inspection-before-exact-byte-and-layout-review`, with no redirect permissions,
compressed byte/hash pin or CSV profile. No layout/header has been invented from
the webpage's descriptive field order. The first hosted pass may retrieve the
direct official ZIP within fixed bounds, report its complete compressed byte count
and SHA256, validate the archive and return safe observed header metadata. It then
exits unsuccessfully with `CSV_PROFILE_AND_BYTE_PIN_UNREVIEWED`, `state: proposed`,
`complete: false`, no spectrum and no scientific admission. An unreviewed redirect
or unsafe/unknown archive fails earlier with equally bounded metadata.

After the parent reviews the actual receipt, a separate source proposal can set
`state: reviewed-exact-byte-and-layout-proposal`, exact compressed bytes/SHA256 and
the precise CSV member, preamble row(s), four header labels and semantic column
roles. Acquisition must then match those byte pins before parsing. Exact headers
and member identity must match; quantities are selected by explicitly reviewed
roles, not guessed column index. No CLI URL/path/pin override is supported.

## Archive and table bounds

Compressed content is at most1MiB; decompressed content at most2MiB; compression
ratio at most100. The ZIP must contain exactly one plain basename CSV member,
stored or deflated. Directories, traversal/absolute/backslash paths, non-ASCII
names, duplicate names or any extras, executable/source/other-archive extensions,
symlinks/special files, encrypted entries, archive comments, executable prefixes
and trailing data are refused. Member reads are bounded; actual length and CRC32
must agree. Raw archive and CSV SHA256 are reported. No extraction to disk occurs.
ZIP/CSV/HTML bytes are inert inputs, never imported, compiled or executed.

The reviewed numeric path requires exactly2002 rows, four finite numeric fields
per row, positive strictly increasing wavelengths from280 to4000nm and three
nonnegative irradiance columns. Duplicates, decreasing/zero/outside-support axes,
wrong endpoints/counts, malformed fields, NaN/Infinity, overflow and nonzero
binary64 underflow reject. Field length is capped at240 characters and numeric
tokens at80, with a bounded exponent. A row-count cap is enforced before admission.
These checks validate source shape and representation, not physical accuracy.

Output roles are `wavelength_nm`, `extraterrestrial`, `global37Tilt`, `directNormal`;
irradiance units remain W/(m2*nm). The original point order/grid and exact Decimal
values are retained as JSON strings. Source exponent spelling can canonicalize;
the raw CSV hash preserves lexical identity. No interpolation, resampling,
rounding-to-target irradiance, normalization to1000W/m2 or optical extrapolation
occurs. Irradiance cannot become absorption or EQE. No wavelength-medium,
measurement-temperature or material-direction context is invented; issuing a
native spectrum token remains separate.

Unknown headers are limited to the first two records. Only short expected
scientific header-prefix shapes may appear as text; other cells return length/hash.
Numeric rows or code-shaped labels are not returned as header facts. A changed
format requires another reviewed exact profile, never a permissive parser fallback.

## Complete applicable notice

The controller captures the full `Data and Software` legal section, not a website
or script dump. It retains every paragraph until the next heading/main/footer
boundary and rejects missing/duplicate sections, unclosed or nonparagraph content,
excessive size or absent critical grant/credit/no-endorsement/support/liability/
indemnity terms. HTML character references are decoded and whitespace collapsed;
the complete visible-text section and its UTF8 SHA256 are retained with raw HTML
SHA256, source URL and retrieval metadata. Nothing is shortened to a summary.
Navigation, other website content and scripts/styles/templates are excluded.

The entire captured notice must accompany every copied numeric table. It grants
use/copy without charge subject to that retention, requires DOE/NLR/Alliance
publication credit, bars promotional endorsement without written permission and
contains no-support, as-is, warranty/liability and indemnity terms. This is not
CC BY or a blanket government-work exemption. The copyrighted ASTM standard
document has [separate permissions](https://store.astm.org/restricted_copyright-and-permissions).
The exact captured notice and applicability must be reviewed before adoption.

## Evidence and status

The only artifact is `solar-spectrum-source-evidence/report.json`, at most1MiB.
A complete proposal contains the2002×4 numeric table, entire notice, exact source
and controller hashes, retrieved timestamps and source/run identity. Every outcome
retains `state: proposed`, `adopted: false`, `scientificInference: false`.
Unsafe/missing-review outcomes have no numeric table and only fixed stage/code
failures; exception text, stack traces and arbitrary source bodies are excluded.
No temporary source files are created; payload processing is memory-only. Numeric
proposal data are intentionally retained in the JSON artifact, not misreported
as deleted. No executable or compiled output is retained.

The workflow is manual, default-branch-only, authorization-variable gated,
GitHub-hosted Ubuntu24.04, ten-minute bounded and contents-read-only with no
persisted checkout credentials. It reuses the existing exact Python binary/image
and isolated/no-bytecode guard before any request. Checkout/upload action commits
match the reviewed project pattern. Pure stdlib tests run first. No package
installation, setup action, source build or local acquisition is part of this task.

There are20 synthetic tests covering staged pins, whole notice retention and
refusal, ZIP paths/types/extras/duplicates/encryption/symlinks/CRC/bombs/container
guards, exact headers/roles, the independently declared2002-point fixture, numeric
bounds, metadata-only header projection and mocked redirect/transport limits.
All20 passed locally. Actual official bytes/layout, complete notice extraction,
redirect observations and numeric proposal remain pending hosted execution and
parent review. This does not claim SLME comparator parity or scientific adoption.
