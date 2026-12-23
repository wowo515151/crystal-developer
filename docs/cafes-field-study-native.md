# Native CAFES field-study inspection

The application-free SDK entry is `packages/sdk/src/cafes-field-study.mjs`.
It exports `inspectCafesFieldRecords(records, signal?)` and
`inspectCafesFieldPackage(text, signal?)`. The fixed agent at
`packages/sdk/src/cafes-field-study-agent.mjs` accepts protocol version 1
methods `cafes.field-study.inspect` and `cafes.field-study.inspect-package`,
each with one argument.

Inspection validates retained record and research-package integrity. Results
remain untrusted, with no execution, import, or replay authority. Source
attribution and the explicit unembedded payload/runtime declarations remain
visible. The package may contain other project evidence, so review it before
sharing. A record hash does not establish scientific accuracy or authenticate
the source observation.

The hosted native fixture uses an explicitly caller-authored, unverified
observation and the existing project store and package exporter. It checks SDK
and agent parity, tampering, cancellation and zero network access. It does not
evaluate a CAFES field or embed source payloads.
