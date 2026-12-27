# Trace a line-path selection edit

Run the fixture-only example with Node 24 from `.source`:

```sh
node --input-type=module -e "import {loadPathSelectionStudy,explainPathPointChange} from './examples/path-selection-study.mjs'; const s=await loadPathSelectionStudy(); console.log(await explainPathPointChange(s.requests.firstOccurrence,s.requests.secondOccurrence));"
```

The supplied line slice maps its three local points to source indices 12, 13
and 58. Local points 0 and 2 share the same fractional coordinates and energy.
They remain distinct selections because the source map preserves both
occurrences. The example checks source band, point, site and orbital indices,
the mapped point coordinates, energy and two synthetic site-orbital values
through the existing Materials Project slice reader.

The chain planner binds the projected point to `Projection.request` and
`Pair.projection`. Changing the selected path point invalidates Projection and
Pair. The independently requested Energy branch stays eligible after its own
artifact integrity check. A comparison requires the same exact export bytes
and distinct mapped point indices. Source rights and authenticity are not
verified, values are fabricated, and this example does not run a solver.

Focused controls:

```sh
node --test tests/path-selection-study.test.mjs
```
