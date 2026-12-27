# Retained molecular compatibility inspection

The shared headless and SDK entry point is
`packages/sdk/src/molecular-compatibility.mjs`. `planMolecularCompatibility`
accepts the exact retained receipt text, an ordered request list, and either
`record-first` or `method-first`. Both directions use one pair predicate and
return an ordered row for each request, per-method/per-record first failures,
stage counts, duplicate references, and the number of distinct records.

This path is read-only. It does not query PubChem, parse a molecular structure,
run a method, or authorize execution. The current retained receipt is pinned to
`.runtime/molecular-identity-structure-followup-20261226-v3/receipt.json` and
SHA-256 `8c32dd81e4c0e1167a03fe6f4ce6ebcf7192476ae732b3da013745fe8da64b4e`.
It has eight distinct source rows. Its provider bodies and property values were
not retained, and it records only an aggregate rights notice. Accordingly the
first failure for the retained rows is `SOURCE_RIGHTS_UNASSESSED`; a caller
cannot change that by supplying rights fields in a request. No row is marked
permitted, method eligible, attempted, completed, or scientifically admitted.

Use request objects with unique `requestId` plus `recordCid` for record-first,
or `methodId` for method-first. A repeated selector is retained as a duplicate
row referring to its first request. Cancellation preserves remaining request
positions. The SDK agent method is `molecular.compatibility.inspect`; the
headless entry is:

```text
node apps/headless/commands/molecular-compatibility.mjs inspect
```

It reads one JSON command from standard input with `protocolVersion: 1`, a
`requestId`, `method: "molecular.compatibility.inspect"`, and one argument
object containing `receiptText`, `direction`, and `requests`. The direct SDK
function validates the retained receipt digest before planning. Method IDs
describe input requirements; this inspection does not establish dependency
availability, provider rights, scientific validity, or solver execution.

The focused local regression is `node --test
tests/molecular-compatibility.test.mjs`. It compares both SDK directions,
tests duplicate and cancellation accounting, rejects altered receipt bytes,
checks request-field injection, and compares the serialized SDK agent with the
actual headless process.
