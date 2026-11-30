# Version 1 contract sources

The checked-in draft-07 schemas, registry, errors and units are the authoritative
serialized contract sources. TypeScript DTOs, SDK declarations and standalone
browser validators are generated from them in the next development task.

A defined contract is not an implemented capability. Every operation is initially
unavailable. Required later operations retain their names and explicit pending
contracts; their parameter/result schemas reject all values until designed and
validated. Before implementing any client for such an operation, add its complete
schemas, generated declarations, tests and documented units. No generic fake
prediction or route result is supplied for an unavailable method. Final project
completion requires all required R1/R2 contracts and capabilities.

The initial defined subset covers transport/controller foundations and bounded
R0 native/view/output operations. Small user-authored inline tables are permitted;
large scientific collections stay native behind run-owned handles. Structure
summaries expose IDs/counts and lattice metadata; full canonical sites belong in
native/persistent artifacts.

The supported schema subset uses refs, objects, finite primitive values, enums,
const, tuples, arrays, anyOf/oneOf and not for an explicitly unavailable contract.
No user schemas are compiled in the browser. JSON wire inspection runs before
recursive validation and limits bytes/depth/nodes without invoking ordinary
data-object accessors. It is not a sandbox for hostile same-page host objects.

Schema validation does not prove handle authority, evidence authenticity,
stoichiometry, cell handedness, occupancy totals, scientific applicability or
manufacturing feasibility. The implementing service must enforce those semantic
invariants. Source/input/ordinary-RPC quotas are enforced by the controller in
their own classes; a string maxLength is not a UTF-8 byte quota.

Lattice rows are a,b,c Cartesian vectors in angstrom. Fractional f maps to
f0*a+f1*b+f2*c. Unknown numeric values carry a tagged status; financial decimals
and rational coefficients have string wire representations. Declared units are
metadata, not an implemented conversion method.
