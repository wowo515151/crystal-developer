# Bounded HiGHS LP chain

[`runHighsLPChain`](../packages/chains/src/chain-highs-lp.mjs) exposes the
opt-in `bounded-highs-lp@1` operator through the shared chain executor. It
accepts the same bounded continuous model as `highs-js-bounded-lp`: two
nonnegative variables, integer objective coefficients and one to four
upper-bound rows. The result is the executor envelope with node status,
artifact, input/definition hashes and a receipt binding the output hash.

The host explicitly selects the existing opt-in solver. Its pinned same-origin
HiGHS-JS 1.16.1 loader and WASM must be provisioned as described in the
[browser adapter notes](browser-gpu-opportunities.md). The default solver list
is unchanged. Cancellation is forwarded to the existing worker host. The
single-threaded kernel and independent worker capacity do not establish
kernel threading, speedup, MILP, physical or economic qualification.

The [hosted fixture](../solver-pipeline/chain-highs-lp-reference/browser-fixture.mjs)
uses the two existing authored LPs and their fixed primal/dual certificates.
It checks the actual chain receipt, invalid/pre-aborted requests, worker
ownership, cancellation, fault closure and fresh-realm recovery.
