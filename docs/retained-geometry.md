# Retained geometry projection

The native SDK exports `projectRetainedGeometry` from
`packages/sdk/src/retained-geometry-native.mjs`. Supply up to 28 distinct
retained JARVIS structure IDs and an explicit primitive `millerIndices` triple.
The serialized agent accepts protocol version 1 and method
`catalogue.geometry.project` with that single request argument.

The projection uses the fixed verified catalogue and the existing lattice
coordinate conversion. It preserves source site identities, fractional
coordinates, Cartesian coordinates in angstroms and any periodic wrapping
used for the operator input. The result binds the pack, structure digest,
source attribution, geometry and declared indices. Complete three-dimensional
ordered cells with at most 12 sites must also satisfy the existing
reciprocal-plane input contract. Missing and unsupported selections remain
visible in the result.

The result supplies validated input for the first-party reciprocal-plane
method using the A^-T convention without 2π. It does not execute that method
or issue a Chain E result. No measured property, physical phase match,
relaxation condition or scientific qualification is established. The
application-free adapter accepts no caller-supplied geometry or source URL.
