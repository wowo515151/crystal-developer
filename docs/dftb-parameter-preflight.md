# Check DFTB+ parameter declarations before requesting a calculation

The opt-in SDK and serialized catalogue agent inspect caller-supplied
metadata only. They cannot load a parameter file, resolve a download,
fetch a licence, install a runtime or start DFTB+. No release is built in.
All records in the [synthetic controls](../tests/dftb-parameter-preflight.test.mjs)
are made up for testing and supply no scientific or legal evidence.

## Ask from a structure or from a parameter release

```js
import { inspectDFTBParameterCoverage, dispatchDFTBParameterCoverageAgent }
  from '../packages/sdk/src/dftb-parameter-preflight.mjs';

const lookup = { by:'structure', structureId:selection.structureId };
const input = { lookup, selections:[selection], releases:[declaration] };
const report = await inspectDFTBParameterCoverage(input, signal);
const response = JSON.parse(await dispatchDFTBParameterCoverageAgent(JSON.stringify({
  protocolVersion:1, requestId:'coverage', method:'catalogue.dftb-parameter-preflight',
  arguments:[input]
}), signal));
```

For release-first discovery set `lookup` to
`{by:'release', familyId, release, manifestSHA256}`. Structure-first returns
one row for each offered release for the selected structure. Release-first
returns one row for each supplied structure against that release. The same
pair has exactly the same decision and evidence fingerprints in both routes.
An empty catalogue gives an empty candidate list. An unrecognized lookup
fails closed. Querying by formula or spelling a convenient filename never
chooses a compatible pair.

## Identify the exact request

Supply a unique `structureId` and lower-case 64-hex `structureSHA256`, the
declared `sites` array of unique `{siteId, element}` and a nonempty
`selectedSiteIds` subset without duplicates. Use the existing element
contract and exact case, such as `Co` for cobalt. Resolve mixtures, partial
occupancies, atom maps, hydrogens and caps independently before selection.
The caller must bind the structure and its site list, which the reader
cannot verify without the original bytes. Partial periodic cells are
excluded. An isolated fragment needs additional charge and boundary review.

Declare all six fields for the physical request.

| Field | Supported declarations |
| --- | --- |
| `boundary` | `molecule`, `periodic-1d`, `periodic-2d`, `periodic-3d` |
| `level` | `non-scc`, `scc`, `third-order` |
| `charge` | Exact signed integer for the selected system from −128 to 128 |
| `spin` | `unpolarized`, `collinear`, `spinor` |
| `purpose` | `local-review` or `public-redistribution` |
| `outputs` | Nonempty unique list of the named outputs below |

## Review one family and release at a time

Provide these fields for each declaration. SHA-256 fields carry declared
identities of retained evidence. They do not verify its bytes.

- `familyId`, `release` and `manifestSHA256` must identify a single release.
  Each element and pair repeats these exact fields plus its `fileSHA256`.
  A foreign member anywhere excludes the mixed release. Neither sort order
  nor the union of partial releases can fix an uncovered selection.
- `profiles` is a list of exact `boundary`, `level`, `charge`, `spin`,
  `outputs` and `validationSHA256` declarations. A single matching profile
  must cover the full requested output list. Use null for absent validation.
- `elements` holds one row per declared `element`, with the four pinned
  identity fields and `terms`. Supply `orbital-basis` and `onsite` for all,
  `hubbard` for SCC and third order, and `hubbard-derivative` for third order.
  Collinear requests require `spin-coupling`. Spinor requests require
  `spin-orbit`. These are conservative metadata prerequisites for this reader.
- `pairs` holds distinct `from`, `to` rows with the same four identity fields
  and `terms`. Given n unique selected species, declare n² directed rows.
  For Ga and N this means Ga>Ga, Ga>N, N>Ga and N>N. Keep each direction
  explicit even if the release declares the same file for both.
  Every row requires `hamiltonian` and `overlap`.
- `provenance` is null or `{recordId,recordSHA256}`. The `rights` field
  is null or `{licenseId,evidenceSHA256,permittedUses}`. Declare only the
  purposes explicitly supported for the whole release, including members.
  Support for private review cannot authorize public copying.

The electronic output labels are `orbital-energies`, `occupations`,
`band-energies` and `projected-fractions`. For `total-energy`, `forces`,
`geometry-relaxation` and `stress`, every pair must declare `repulsion`.
The latter three also require `force-derivatives`. Band energies and stress
require a periodic boundary. These checks deal only with declared terms.
Actual basis content, electronic conventions, dynamics, numerical stability,
parameter quality, permitted chemical environment and reference accuracy
need independent checks.

## Read decisions and exclusions

Use `requiredPairs` to inspect the exact matrix. `missingPairs` names
absences and `missingPairTerms` identifies present files lacking electronic
terms. Inspect `missingRepulsionPairs`, `missingDerivativePairs`,
`missingElements`, `missingElementTerms` and `mixed` separately. Each
requested output retains its own reasons. `declared-only` refers strictly
to a supplied parameter compatibility claim. `independentReviewReady`
also needs declared source, rights for the intended use and a matching
profile validation digest. Neither status verifies rights or execution.
All positive cases return `eligibleToRun:false`.

The SDK snapshots the input before its first asynchronous hash. The request
and declaration hashes bind compact JSON in property order. No provider
identity or content is inferred from those digests. Limit one call to 12
structures and 8 releases. Use at most 1024 sites and 16 selected elements
per request, and 32 element rows, 1024 directed rows and 64 profiles per
release. The inbox accepts at most 1 MiB, with an agent reply cap of 512 KiB.
Split a large metadata inventory into smaller structure or release batches.
Keep a parameter family intact within each request.
