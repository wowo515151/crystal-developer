# Explicit PubChem data commands

The native SDK source entrypoint `packages/sdk/src/pubchem-data-agent.mjs`
exports `dispatchPubChemDataAgent(text, { signal } = {})`. Supply a serialized
version 1 command, for example

```json
{"protocolVersion":1,"requestId":"search-1","method":"pubchem.data.search","arguments":[{"query":"water"}]}
```

Search accepts a name, formula or CID. Present the returned matches for explicit
selection. Submit `pubchem.data.capture` with `arguments` containing one object
such as `{"cids":["962"]}`. The capture accepts bounded unique selected CIDs
and retains per-record availability and provenance. Inspect the response's
`ok` and record statuses. A successful envelope can contain unavailable records.

These commands can request public provider data. They use the shared paced
client and accept cancellation. The caller controls disclosure of returned
captures and must review item-specific rights. No arbitrary URL or file is
accepted. The optional `fetchImpl` is a trusted caller transport for authored
tests. Existing identity inspection and MMFF94 commands remain separate.
Capture does not run a solver. Use the existing explicit selection command
with the returned capture for inert input preparation.
