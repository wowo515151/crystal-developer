# Native scientific query qualification

[Run 50695861151](https://github.com/wowo515151/crystal-developer/actions/runs/50695861151)
passed all 17 original query cases and 20 native MaterialRow guard checks at
f99a27f20fc9f64c0e9363ec8be828324b35ad03.

The native row guard checks the bounded v1 row shape, identifiers, subject,
unknown values, conditions, hashes and owned provenance validation. Malformed
nested fields, invalid units, oversize values, prototypes and accessors are
rejected. This is an explicit native implementation, with no claim of
equivalence to generated validators.

The original query cases retain literal reference values, missing/corrupt
shard coverage, condition isolation, cancellation, projection and paging.
The native ratio backend and owned validators were used with synthetic
in-memory fixtures. Production generated validators, strict typing, public
deployment and exhaustive real catalogue coverage remain unqualified.
