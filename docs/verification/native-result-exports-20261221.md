# Native result and project export qualification

The bounded native qualification ran at source commit
`723ec8caed2b3f672a172eee96e021deb110c2e8`, GitHub Actions run
[50709628897](https://github.com/wowo515151/crystal-developer/actions/runs/50709628897).
The exact 260-member source profile has SHA-256
`ad8e705ce021ef605244d04a4a15171f35b9a13d353d7ed29cde689809d3b437`.
The runner pins all 249 schemas, admits the checked native schema subset, and
uses the existing native validators, project/artifact stores and result formatter.
The workflow uses the fixed hosted Node runtime without installing dependencies.

All 14 Node tests passed, including the 22 original project checks, seven
result-export cases, five CSV cases and a native project/result binding case.
The shared original result-export assertions retain their fixture and expectations.
The binding case preserves source, inputs, revisions, conditions, raw values
and artifact/run identities through portable project import. It also checks that
a copied result cannot obtain native artifact selection authority. The original
151-row export, exact negative decimal strings, unknowns, formula-like text,
cancellation, foreign/tampered requests and byte limits remain covered.

This is native formatter and in-memory project-store evidence. It does not
exercise browser transfers, the actual UI/JSON-console transport, generated
compiler/guest parity, durable storage or physical scientific admission.
Portable project inspection remains inert, and pack references do not embed
the referenced dependencies. The historical UI/console evidence remains
separate from this current native result.
