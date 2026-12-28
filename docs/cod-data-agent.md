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

## Optional local native CIF

The workbench can attach a user-selected local CIF or mmCIF to the currently
selected COD ID. This route does not fetch a CIF or send the file to OPTIMADE.
The agent exposes the corresponding bounded method:

```json
{"protocolVersion":1,"requestId":"native-cif-1","method":"cod.data.inspect-native-cif","arguments":[{"id":"1000001","formula":"MgO","fileName":"local.cif","text":"<user-provided CIF text>"}]}
```

`text` is limited to 2 MiB of UTF-8 data. The response keeps the exact source
text, source byte count and SHA-256, shared-tokenizer cell scalar values
(including uncertainty notation), and parsed asymmetric atom-site rows in source order.
The parsed rows are retained before any XYZ conversion. A declared COD ID or
formula that contradicts the selected record is rejected. Missing declarations
leave the supplied file unauthenticated; the file remains separate from the
OPTIMADE selection, and its reuse rights stay unassessed. The method does not
persist the file or establish phase, specimen, property, or source-record
identity. The caller controls disclosure because the response contains the
full source text.
