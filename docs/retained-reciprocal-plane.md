# Retained reciprocal-plane operation

The opt-in native SDK exports `executeRetainedReciprocalPlane` from
`packages/sdk/src/retained-reciprocal-plane-native.mjs`. Supply one retained
structure ID and an explicit primitive Miller-index triple. The serialized
agent accepts protocol version 1, method `catalogue.reciprocal-plane` and one
such argument.

The operation obtains the fixed source-bound projection, then uses the shared
native chain scheduler and existing first-party reciprocal-plane operator.
The result binds the source pack and structure, projected geometry, indices,
method, units and artifact hash. Unsupported cells, missing IDs and cancelled
requests are rejected before computation. The reciprocal convention omits 2π.

This is a native-only cell-geometry calculation. It establishes no measured
property, equilibrium structure, physical phase match or scientific
qualification. The public route and portable Chain E evidence are unchanged.

The companion [structure](retained-structure.md) and
[geometry projection](retained-geometry.md) interfaces list and inspect the
28 retained JARVIS records and project 25 eligible cells. The projection
requires complete three-dimensional ordered cells of at most 12 sites. The
excluded records JVASP-42723, JVASP-43052 and JVASP-87336 have 28, 14 and
30 sites respectively. Projection alone does not execute an operator.

The hosted native-only [plane check](https://github.com/wowo515151/crystal-developer/actions/runs/51457749782)
at `67e5ef4f` completed JVASP-1002 (100), JVASP-10076 (010) and JVASP-1219
(111). The SDK and serialized agent matched the source-bound results and
checked reciprocal duality and d-spacing at relative tolerance `1e-9`.
Unsupported, missing, invalid and pre-cancelled requests were rejected.
The [listing](https://github.com/wowo515151/crystal-developer/actions/runs/51455188726)
and [projection](https://github.com/wowo515151/crystal-developer/actions/runs/51456611581)
checks provide separate evidence. Public route activation, portable Chain E,
strict types and physical qualification remain open.
