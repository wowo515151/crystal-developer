# Native contract generation

The explicit native generator reads the maintained v1 schemas and registry using
project-authored code and Node built-ins. It emits DTO declarations, a self-contained
validator module and declarations, SDK declarations, and a custody manifest. It
does not invoke the hosted generator or change the default generation path.

From the repository root, choose a new directory under the workspace's private
`.runtime` directory.

```powershell
node scripts/generate-contracts-native.mjs --out ../.runtime/native-contracts-review
node --test tests/native-contract-generation.test.mjs
```

The output directory must not exist. The manifest identifies the native generator
and hashes its source inputs and emitted files. It includes the current registry
snapshot. The tracked historical manifest is read as a compatibility baseline
and remains unchanged. Within a protocol version, existing defined method and
row contracts retain their transitive schema hashes and metadata.

The validator interprets the draft-07 keywords used by the current schemas.
Schema admission rejects unsupported keywords and unresolved references.
Validation checks plain JSON data, Unicode, finite numbers, bounded size, depth,
nodes and work. The implementation is a bounded project subset, with first-error
diagnostics and resource limits. It makes no claim of general JSON Schema
compatibility or identical Ajv diagnostics. Numeric, unit, provenance and other
domain semantics beyond the schemas still require their native services.

The declarations describe schema shapes and registry signatures. TypeScript
compiler qualification, generated SDK runtime integration and the full browser
runtime remain unverified by this isolated generation. The historical hosted
generator and its held foreign dependencies remain unchanged. Native output
hashes are distinct from the historical manifest and require review before any
production activation.
