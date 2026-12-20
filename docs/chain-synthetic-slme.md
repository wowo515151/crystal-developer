# Synthetic SLME handoff

The [native handoff](../packages/chains/src/chain-slme.ts) passes a closed,
code-owned synthetic spectrum and scenario to the existing referenced SLME
service through the shared executor. The portable receipt binds the input and
output hashes. Inspection checks integrity and remains untrusted.

The [hosted qualification](https://github.com/wowo515151/crystal-developer/actions/runs/50570615542)
at `d79dcc31dd41e316a76176964fbea84d45b779ed` passed the complete fixture against
the analytical current reference and retained radiative-current oracle. It
also checked missing coverage, context mismatch, tampering, forged selection,
and pre-cancellation. The two incomplete cases remain unknown.

This is synthetic screening evidence. It establishes no material, phase,
specimen, model, achieved-device efficiency, cost, or physical qualification.
The [workflow](../.github/workflows/hosted-chain-slme.yml) and
[profile](../solver-pipeline/hosted-chain-slme/profile.json) pin the hosted
source and reference inputs.
