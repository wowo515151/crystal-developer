# Reproducing generated contracts

The checked-in `packages/contracts/schemas/v1/*.schema.json` and `registry.json`
are authoritative. Generation does not implement the methods or grant host access.
Only the approved GitHub-hosted Linux workflow executes the pinned dependencies.
The generator rejects workstation/self-hosted execution and npm root extensions.

Run on that runner after the lockfile-controlled install:

```sh
node scripts/generate-contracts.mjs --out .generated-contract-first
node scripts/generate-contracts.mjs --out .generated-contract-second
node scripts/generate-contracts.mjs
node scripts/generate-contracts.mjs --check
```

`--out` creates a candidate mirror in a repository subdirectory, including the JSON
manifest. Generated code stays on the hosted runner. Only the JSON manifest is
reviewed and committed locally; generated declarations and bundled validator code
are materialized and shipped by Actions. Schemas, generator source and exact tool
locks remain in Git.

With no arguments, generation first requires its fresh manifest to match the
committed baseline byte for byte, including source and output hashes. Only then
does it materialize the four code/declaration files. It never overwrites the JSON
baseline. A missing or stale baseline fails and directs the operator to a separate
`--out` proposal. Thus changed sources require a reviewed manifest update before
ordinary builds can materialize their outputs.

`--check` first verifies the exact baseline and registry compatibility, then
compares the materialized output files and rejects stale or unexpected files in
the generated directories. It never updates canonical outputs. The hosted checker
compares two complete generations, checks strict TypeScript semantics, tests
standalone validators with dynamic compilation disabled, and returns a bounded
report plus JSON manifest for review. Code artifacts are not downloaded for local
inspection. Manifest proposals require separate source identity and exact-byte
digest verification before adoption.

The five generated files are:

- `packages/contracts/generated/dtos.d.ts`: DTO declarations from pinned
  `json-schema-to-typescript`. Root URN references become internal definitions in
  an in-memory catalogue only; external reference resolution is disabled. Public
  aliases project those generated definitions. Reject-all pending schemas project
  to `never` explicitly, since an unconstrained TypeScript type would allow calls.
- `packages/contracts/generated/validators.mjs`: all named `validate{SchemaTitle}`
  exports from Ajv standalone code. Ajv's unchanged CommonJS output is bundled
  together with its runtime helpers through pinned Vite into one browser ESM file.
  This avoids runtime helper `require`, schema compilation, remote imports and
  `Function` use without editing emitted validator code. This file includes bundled
  Ajv helper code; the acquisition/license evidence covers that dependency.
- `packages/contracts/generated/validators.d.mts`: typeguard declarations and
  validation error metadata for the ESM validators.
- `packages/contracts/generated/manifest.json`: tool versions, input/output
  SHA-256 digests, schema/export mapping and the registry compatibility baseline.
- `packages/sdk/generated/crystal.d.ts`: one self-contained ambient `@crystal/sdk`
  module for compiler virtual libraries, including generated DTOs, `StudyContext`
  and host API signatures. Tuple requests spread their tuple type; asynchronous
  methods return promises; seeded `random` remains synchronous. Pending methods
  require an impossible `never` argument.

No generation timestamps, source checkout locations or workflow run IDs enter the
output. The manifest includes the generator source and lockfile digests. Fixed
scratch paths are deleted after bundling and preexisting scratch paths cause failure.

Within a protocol version, existing methods cannot disappear or change their
surface, execution mode or parameter style. Existing defined request/response IDs,
transitive whole-schema digests and unit metadata must match. Completing a pending
method or adding a method is allowed. The schema comparison is deliberately
conservative: annotation changes to an established schema also require an explicit
protocol version change or separately reviewed baseline migration. A protocol
version increase allows incompatible evolution; decreasing it is rejected.

Wire guards, validator results, semantic scientific invariants and host capability
checks remain separate responsibilities. A generated TypeScript declaration is not
runtime validation or proof that a service is implemented.
