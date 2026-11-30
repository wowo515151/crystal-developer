# Keep generated code on the hosted runner

The authoritative JSON schemas, registry, generator, pinned tools and exact-byte
generation manifest are committed. Actions materializes DTO declarations, the
ambient SDK and standalone validators for type checking, application bundling and
the Pages distribution. Generated code is not downloaded to or executed on the
workstation. Only the bounded JSON manifest and validation evidence return to the
source controller.

This applies the original draft's hosted acquisition and distribution design
(sections 3.8 and 20.1). CI detects generated changes by comparing every source and
output hash with the committed manifest, then comparing materialized files with a
fresh generation. Two independent generations must agree byte for byte. A stale
manifest or declaration fails; generation cannot silently refresh its baseline.

A manual proposal produces a new JSON baseline. The controller verifies exact
repository, workflow, run, commit, artifact digest, input hashes and output
inventory before adopting that data. It does not execute artifact commands. A
subsequent clean check must reproduce the adopted hashes. Existing defined method
contracts additionally pass the registry compatibility gate.

The change keeps source preparation useful under native review's refusal to
authorize internet source inspection from an Agent Inbox approval alone. It does
not waive a native restriction or change the final SDK, runtime or science scope.
The original draft remains untouched.
