# Explicit COD data commands

The native SDK source entrypoint `packages/sdk/src/cod-data-agent.mjs`
exports `dispatchCodDataAgent(text, { signal } = {})`. Search by exact formula
and explicitly choose from the returned COD records:

```json
{"protocolVersion":1,"requestId":"search-1","method":"cod.data.search","arguments":[{"formula":"MgO"}]}
```

Use the chosen COD ID and the same formula with `cod.data.select`, for example:

```json
{"protocolVersion":1,"requestId":"select-1","method":"cod.data.select","arguments":[{"id":"1000001","formula":"MgO"}]}
```

The illustrative ID above is not a verified MgO record. Select only an actual
search result. Selection retrieves and checks the record again using the shared
COD OPTIMADE service. It returns the source record and a periodic-geometry
decision, including an explicit exclusion if the necessary periodicity, cell,
site or occupancy information is missing. Source coordinates remain in their
declared representation. `sourceFieldsSHA256` identifies the JSON encoding of
the selected `record.sourceFields` as returned, with its declared key order.
It is a representation hash, and does not identify a raw provider response.
A successful command envelope can contain an
ineligible selection. The decision does not establish phase, property or
specimen identity, physical validation, rights admission or runtime authority.

The caller controls disclosure and must review record-specific attribution and
rights. The commands accept a cancellation signal, use provider pacing and
backoff, and do not accept arbitrary URLs or files. An optional `fetchImpl` is
reserved for trusted caller transports and authored-response checks. No method
executes a solver or automatically selects a search result.
