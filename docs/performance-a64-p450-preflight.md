# A64 to P450 preflight

`scripts/performance-a64-p450-preflight.mjs` authenticates the 13:00 ABT A64
readback and its exact installed `management/state.json`, carries the immediate
A63 readback/closeout and retained A63 state snapshot, and verifies that P447's
receipt/readback are the comparison predecessor. Its handoff writer reserves a
new `.runtime` folder through `prepare-managed-handoff.mjs`, then writes only
`draft.json` and a compressed exact state snapshot.

The December 27 parcel at
`.runtime/a64-p450-authenticated-preflight-20261227-v1/` is inert. It targets
the 14:00 ABT P450 context with C449 as the required immediately preceding
Conformance role and P447 as the comparison baseline. It contains no usage
observation, P450 reservation, role installation, or future review evidence.

After an authentic C449 review is installed, build `cycleInputs` from the exact
receipt, readback, publication, and state files, mapped to their SHA-256 values.
Then call `bindP450FromActualC449(root, cycleInputs)`. This delegates to the
existing `scripts/performance-context.cjs` validator and checks P450/P447
sequence continuity. The binder rejects a missing C449. Do not reuse the saved
state snapshot as current state; it preserves the exact A64 baseline for the
handoff and future reconciliation.

Focused regression: `node --test tests/performance-a64-p450-preflight.test.mjs`.
