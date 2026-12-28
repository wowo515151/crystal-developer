# Trace a line-path selection edit

Run the fixture-only example with Node 24 from `.source`:

```sh
node --input-type=module -e "import {loadPathSelectionStudy,explainPathPointChange} from './examples/path-selection-study.mjs'; const s=await loadPathSelectionStudy(); console.log(await explainPathPointChange(s.requests.firstOccurrence,s.requests.secondOccurrence));"
```

The supplied line slice maps its three local points to source indices 12, 13
and 58. Local points 0 and 2 share the same fractional coordinates and energy.
They remain distinct selections because the source map preserves both
occurrences. Comparing the two gives `energyAgreement: null` and
`reason: 'DIFFERENT_OCCURRENCE'`. Each supplied reading stays visible.
The example checks source band, point, site and orbital indices,
the mapped point coordinates, energy and two synthetic site-orbital values
through the existing Materials Project slice reader.

The chain planner binds the projected point to `Projection.request` and
`Pair.projection`. Changing the selected path point invalidates Projection and
Pair. The independently requested Energy branch stays eligible after its own
artifact integrity check. A comparison requires the same exact export bytes
and distinct mapped point indices. Source rights and authenticity are not
verified, values are fabricated, and this example does not run a solver.

`runPathPointRecovery` also uses the existing checkpointed study executor and
the SDK reader. It first checkpoints the two independent inputs, changes the
projection point, authenticates the prior plan, then rechecks artifact custody
before it reuses Energy. The run executes Projection and Pair. Its result and
outputs match a clean execution. The same old checkpoint without authenticated
input rebinding is rejected as `STALE_CHECKPOINT`. A second recovery with
Energy reuse permission revoked records Energy as failed and Pair as skipped.
The example uses in-memory checkpoint custody for this local synthetic control.

```sh
node --input-type=module -e "import {loadPathSelectionStudy,runPathPointRecovery} from './examples/path-selection-study.mjs'; const s=await loadPathSelectionStudy(); const r=await runPathPointRecovery(s.requests.firstOccurrence,s.requests.secondOccurrence,s.requests.firstOccurrence); console.log({reused:r.reused,dispatched:r.dispatched,outputParity:r.outputParity,staleReceiptCode:r.staleReceiptCode,revoked:r.revoked});"
```

Focused controls:

```sh
node --test tests/path-selection-study.test.mjs
```
