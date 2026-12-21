# Declared detector chain

`runDeclaredDetectorChain(request, signal)` in
[`chain-declared-detector.ts`](../packages/chains/src/chain-declared-detector.ts)
uses the shared native chain executor and the existing declared detector study.
The input is the same bounded declared study request accepted by
`evaluateDeclaredDetectorStudy`. The fixed operator is
`declared-detector-study@1`. Its ports are
`declared-detector-request-unverified@1` and
`declared-detector-study-unverified@1`.

The returned chain records definition/input hashes, node status and a receipt
binding the study output. A successful node retains the frozen declaration-derived
study returned by the detector service. This base result does not establish
project-retention authority. Unknown inputs remain unknown. The chain makes no device,
source, rights, scientific or public-release admission claim. Cancellation is
forwarded to the existing executor and study service.

The [hosted qualification](https://github.com/wowo515151/crystal-developer/actions/runs/50734005917)
at `34c0b337` failed in the combined retrieve/verify/execute step. Official
metadata does not identify the failing substage. The source-only graph check
matched 13 committed files. The new chain's runtime qualification remains open;
the earlier declared-study qualification does not establish this integration.

The [stage-separated run](https://github.com/wowo515151/crystal-developer/actions/runs/50735125198)
passed source retrieval and verification but failed execution. The runner was
then corrected to use the base study's frozen data rather than an unavailable
issuance API. The [corrected run](https://github.com/wowo515151/crystal-developer/actions/runs/50735577909)
again passed verification and failed execution. The precise execution failure
is unknown from the permitted metadata. No runtime qualification is claimed.

The split execution step had also referred to a shell-local runner variable
from the preceding step. The corrected workflow uses a fixed runner path and
requires bootstrap, nominal/oracle, unknown/invalid and cancellation phases.
All four phases passed in the [hosted check](https://github.com/wowo515151/crystal-developer/actions/runs/50736607379)
at `d652559c`. Each phase is mandatory; the result covers the authored declared
study and its executor bindings. It does not establish device qualification,
strict type checking or public-release readiness. Earlier failures remain above.
