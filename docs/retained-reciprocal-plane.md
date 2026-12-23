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
