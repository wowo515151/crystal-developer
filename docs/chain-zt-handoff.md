# Synthetic ZT handoff

`packages/chains/src/chain-zt.ts` exposes an opt-in, process-local fixture handoff to the existing
`derive:zt-total-open-circuit` 1.0.0 service through the shared bounded executor. It accepts only
native-issued tokens for four code-owned synthetic cases. Serialized tokens cannot authorize
execution. The result retains the fixture inputs, method, source provenance, input/output hashes
and the native known or unknown result. The reference is nominal scalar arithmetic at 500 K.

The existing derivation enforces exact phase/specimen identity, matched conditions and units,
total open-circuit thermal conductivity, synthetic solid state and supported evidence. The
negative cases retain boundary, phase and temperature failures. Derived uncertainty remains
unknown. Source-local thermoelectric curve tokens are not canonical specimen bindings and are
not accepted here. Imported records, measured materials and device performance remain unqualified.
No SDK or application capability is enabled by this module.

GitHub Actions run [50559700667](https://github.com/wowo515151/crystal-developer/actions/runs/50559700667)
at `b54cb7256463c7b2dca85efa75f7d98d445c2fd2` passed the three fixed hosted groups with
13 source pins. They cover nominal ZT = 1, the three withheld cases, serialized-token denial
and pre-cancelled execution. This is synthetic software evidence for the exact source revision.


## Opt-in SDK and automation handoff

The R1 SDK exposes `studies.runSyntheticZT({ case })` and
`studies.inspectSyntheticZTProject({ project })`. The existing headless and in-page automation
interfaces expose the corresponding `runSyntheticZT` and `inspectSyntheticZTProject` methods.
The case is one of `reference`, `thermal-boundary`, `phase-mismatch` or
`temperature-mismatch`. The native host creates its own process-local fixture token on an explicit
run. Inspection checks a bounded portable project and returns untrusted evidence without executing
or granting authority. The default R0 profile and global registry availability remain unchanged.

The SDK source contracts are additive. Production generated contracts remain stale and held.
The hosted check generated isolated first-party native contracts and exercised the synthetic SDK
factory in a Node VM realm. It does not qualify the production compiler, QuickJS, generated
distribution, measured transport or device performance.

GitHub Actions [50563216374](https://github.com/wowo515151/crystal-developer/actions/runs/50563216374)
at `dece2a88925bc6ba23cc138e64da442208ab6d97` passed one bounded SDK and agent test with
306 pinned files and 90 observed source modules. It checked the reference and three unknown
outcomes, agreement with a separately run controller study, inert inspection, invalid requests,
direct-service pre-abort and zero observed fetch calls. Active bridge cancellation and the full
WorkbenchSession were not qualified. The service and UI reuse the native
engine and codec. The prior [50562765962](https://github.com/wowo515151/crystal-developer/actions/runs/50562765962)
at `a0e7479db08e24e1b7e6b3db466e9c23fa1bcffd` failed native JSON validation because the
adapter read a nonexistent `.text` from the project string. The correction preserves that string.
No scientific admission or default capability activation follows from this check.


## Bounded in-flight bridge cancellation

GitHub Actions [50564719507](https://github.com/wowo515151/crystal-developer/actions/runs/50564719507)
at `bc6f02e49d23617961a3c8de8ed2272f95cb3dba` passed one hosted test with 306 pinned
files and 85 observed source modules. An in-process transport connected the existing synthetic
SDK factory, BridgeSession, native broker and real ZT service. A scheduling hook held the real
native task after its calculation completed. Closing the bridge cancelled the pending guest and
broker request while the earlier completed result remained unchanged. The occupied scheduler
slot stayed held until settlement, then one queued recovery ran and the scheduler drained.

A separate case delayed an actual successful broker response in transport. Closing the bridge
returned cancellation and the late successful callback was ignored. The synthetic Node VM realm
and isolated first-party native contract generation do not qualify production QuickJS, the full
RunController or worker termination. This test does not establish CPU preemption, durable
artifact recovery, full interface parity or scientific admission.
