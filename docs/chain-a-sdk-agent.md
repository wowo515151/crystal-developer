# Chain A native SDK and host commands

The candidate R1 profile exposes `studies.runChainA` and
`studies.inspectChainAProject`. Host and agent commands use `runChainA` and
`inspectChainAProject`. The global registry leaves them unavailable by default.

Run requests contain `capture` and `selectedCID`. A version 1 capture has the
two ordered records for CIDs 962 and 241. Version 2 supplies an explicit ordered
list of 1–16 unique positive numeric `cids` and matching `records`. Each
record contains bounded SDF capture metadata or an unavailable outcome.
The selected CID must belong to the cohort. Capture limits are 64 KiB per
record and 256 KiB per cohort. The finite-point projection accepts 2–32 points
within the existing coordinate bounds. The portable package limit is 2 MiB,
with transport limits also applying.

The response includes the selected `study`, portable `project`, and
`trust: "native-produced"` for the native computation. Both run and inspection
declare `sourceCaptureTrust: "caller-supplied-unverified"`,
`scope: "finite-supplied-point-distances"` and `scientificallyQualified: 0`.
URLs, CIDs, hashes, identity checks and rights notices are caller claims.
Consistency checks do not verify provider identity or rights. No URLs are
fetched. Rejected and unavailable records remain in the study denominator.

Inspect with `{ project }` to validate the saved bindings without running
the chain. The returned study is `integrity-checked-untrusted` and acquires
no native handle or scientific admission.

The [hosted synthetic qualification](https://github.com/wowo515151/crystal-developer/actions/runs/50546894764)
passed at `ca7006596c4a10e53232def737c4fb133ed3078f`. It covers finite-point
parity, selected artifact binding and inert inspection. Browser deployment, compiler,
isolation, in-flight cancellation and full SDK qualification remain separate.
