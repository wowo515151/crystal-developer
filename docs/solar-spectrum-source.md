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

The initial inspection ran as46652576357 at source
`df7821f9a63069b8cc5a9b241d5924a9292d26ae`; artifact15490546401 ZIP SHA256
`9472694bf5871e90df15bf56e708dd559ef884fd13c920e35ed19ff78b145fc2`.
It stopped as expected at `CSV_PROFILE_AND_BYTE_PIN_UNREVIEWED`, without returning
numeric rows. The direct official ZIP was25833 bytes, SHA256
`de6ed831cd7426d9a7147d5c0a48b1e67a483cb7f8ecd6d3ae846848154a5657`.
Its sole CSV was `ASTMG173.csv`,81381 bytes, SHA256
`b48a6635ce398f7e0fa392150d68b5793ed7f2a65d9e2406bec7e6be9fb20954`.
The exact observed preamble/header, including the two spaces in the global-tilt
header, are now recorded in the prepared policy, with all four column roles.
No layout/header has been invented from the webpage's descriptive field order.

This remains `prepared-pending-operator-terms-approval`, not an acquisition or
adoption authorization. An operator decision is pending because the actual notice contains
indemnity terms beyond a routine source-execution assumption. The native
`assert_terms_approval` gate runs before any request and refuses pending approval.
The workflow also requires `NLR_G173_TERMS_AUTHORIZED=true` in addition to existing
hosted authorization. No new numeric acquisition, scientific use or public copying
is authorized while that decision is pending.

Only after explicit operator approval may the parent bind `approvedNoticeSHA256`
to the exact legal-section pin and move to `reviewed-exact-byte-and-layout-proposal`.
Acquisition must match the prepared compressed byte/hash pins before parsing and
the complete legal-section hash before accessing the ZIP. Exact headers/member
identity must match; quantities are selected by reviewed roles, not guessed
column index. No CLI URL/path/pin or approval override is supported.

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

The first parser incorrectly included Share/Last Updated as two additional
paragraphs, because the actual content was a div rather than a main element. That
historical receipt remains retained, with old mixed text SHA256
`3835cb321eb8d9effe06b588e6c549605bea03e1b1fd77cdd655bae9cb918433`;
it is not the proposed corrected legal pin.

Read-only official-page DOM inspection verified that `Data and Software` H2 and
its exactly two legal paragraphs are direct children of
`div.sfContentBlock.sf-Long-text`; its closing div precedes the separate page-tools
block. The repaired parser binds to that observed container and its matching end
tag. It includes both complete legal paragraphs, never stopping at a convenient
phrase or filtering text matching Share/Last Updated. Such words inside a legal
paragraph remain preserved. Missing/changed containers, extra section headings,
extra legal paragraphs, an unclosed boundary or nonparagraph content fail closed.

The proposed two-paragraph text SHA256 is
`1592c301d62f2722a6cc0d7366fb0209a5041239581271a1ba3af9638781c7ba`.
It was derived from the retained inspection text using the independently observed
DOM boundary; actual repaired hosted extraction still needs verification. The old
raw HTML SHA256 is retained in the source receipt, not enforced as a whole-page
pin, since navigation/scripts/UI are outside the copied legal section.

The controller rejects excessive size or absent critical grant/credit/
no-endorsement/support/liability/indemnity terms. HTML character references are decoded and whitespace collapsed;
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

The workflow is manual, default-branch-only, hosted- and terms-authorization gated,
GitHub-hosted Ubuntu24.04, ten-minute bounded and contents-read-only with no
persisted checkout credentials. It reuses the existing exact Python binary/image
and isolated/no-bytecode guard before any request. Checkout/upload action commits
match the reviewed project pattern. Pure stdlib tests run first. No package
installation, setup action, source build or local acquisition is part of this task.

There are24 synthetic tests covering staged pins, whole notice retention and
refusal, ZIP paths/types/extras/duplicates/encryption/symlinks/CRC/bombs/container
guards, exact headers/roles, the independently declared2002-point fixture, numeric
bounds, metadata-only header projection and mocked redirect/transport limits.
They include the realistic nested content/page-tools wrapper, two-paragraph
extraction, extra/missing boundary and exact notice-pin refusals, retention of
legal words rather than UI-text filtering, and the pending-approval gate.
All24 passed locally using only synthetic records and standard-library arithmetic.
Actual repaired notice extraction and numeric proposal remain pending explicit
operator approval, hosted execution and parent review. This does not claim SLME
comparator parity or scientific adoption.
