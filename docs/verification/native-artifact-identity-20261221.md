# Native artifact identity qualification

Source `748a63ee7b2c5a9f8942170c80e67c14a3df0376`, hosted
[run 50710419498](https://github.com/wowo515151/crystal-developer/actions/runs/50710419498)
passed the 26 original artifact checks and three additional stored-identity checks.
The fixed 257-member source profile has SHA-256
`5b38744e73188fc53a14e1941ccf3ae7f270c0cd22b70d66848e26594a34dd7b`.
The native schema runtime validates the 249 pinned schemas and the existing
artifact store and run-handle registry enforce ownership. The original check
bodies are shared unchanged with the historical check script.

The bounded checks cover frozen collections, stale and cross-run references,
authorized selection and fresh rebinding, source/provenance and exact values,
project isolation, partial/complete status, cancellation, quotas, failed and
in-flight writes, and stored-data tampering. The additional checks independently
hash the persisted canonical payload and reject changed source, provenance and
values. A copied selection cannot acquire native authority.

This run uses the explicit memory backend. The separately recorded browser
IndexedDB close/reopen evidence remains scoped to its own fixture. This run does
not establish browser durability, strict generated types, compiler/guest parity
or scientific admission.
