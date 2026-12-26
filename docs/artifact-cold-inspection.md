# Inspect a synthetic artifact after process loss

From the source checkout root with Node 24 and built-in TypeScript support, run

```sh
node tests/artifacts/cold-inspection.mjs
```

The [driver](../tests/artifacts/cold-inspection.mjs) reads the local v1 JSON schemas.
It starts one writer and two independent readers using the same Node executable and this
fixed module. The writer issues a synthetic artifact through the in-memory store.
The parent passes the JSON over standard input to each new reader after the writer exits.
No saved fixture or package installation is required. The single JSON result includes
four process IDs, both pins, each inspection receipt and both rejection lists.
The driver exits unsuccessfully on a mismatched digest, child failure or missing rejection.

The trusted host retains the request and canonical record SHA-256 values outside the
artifact. The test fixes both values in its source and checks them independently in
each process. The process version identifies the reader protocol. The Node host version
is reported separately. The [inspection helper](../packages/artifacts/src/inspection-receipt.ts)
also requires current store authorization and compares the selected method, version,
project, source, scope and exact inputs. Its result is an inert report.
Deserialized selections, matching IDs and inspection receipts cannot replace native
selection. Both readers exercise these denials plus stale source and version fields,
content changes with a recomputed inner digest, and a missing authorization.

This control covers synthetic JSON and process-local selection identity. It leaves browser
storage, checkpoint continuation, cache admission, operator execution and artifact rights
unverified. Keep historical receipts as recorded. Pin a new fixture independently when
changing the control's request or canonical record.
