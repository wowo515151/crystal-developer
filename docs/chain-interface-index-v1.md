# Chain interface index v1

Qualification snapshot as of 20 December 2026, 02:27 UTC
(19 December, 20:27 ABT). Each link identifies
a particular source revision and hosted run. Later source edits do not inherit
that qualification. The [registry](../packages/contracts/registry.json) and
[R1 profile](../apps/headless/src/sdk-profiles.json) describe opt-in contracts.
These studies are absent from R0 and unavailable in the global registry.
An explicit R1 host can supply the opt-in capabilities without changing the
global registry. Production generated contracts, compiler and QuickJS remain held.

## Interfaces

The SDK names below are under `studies`. Host and agent commands use the same
names without that prefix. Each run has a corresponding inspection command.
Inspection validates portable evidence and returns untrusted data without
execution. The shared workbench save action accepts only a current native result
and uses the selected project's revision and CAS. Standalone export is text
only. See [retained evidence](retained-chain-evidence.md) and
[ceramic retention](ceramic-retained-evidence.md) for limits.

| Tool and guide | Standalone and workbench domain | Native, SDK and retention | Accepted source and run |
| --- | --- | --- | --- |
| [A](chain-a-native.md), [SDK](chain-a-sdk-agent.md) | Captured finite-point distances, ordered 1-16 CIDs and explicit selection. Source and rights are caller claims. No provider verification. | Native cohort service; `runChainA`, `inspectChainAProject` opt-in. Shared view saves selected or unavailable outcomes. Live retrieval was not exercised. Standing data authorization remains subject to source rights and native limits. | SDK [ca70065](https://github.com/wowo515151/crystal-developer/commit/ca7006596c4a10e53232def737c4fb133ed3078f) / [50546894764](https://github.com/wowo515151/crystal-developer/actions/runs/50546894764); workbench [a57a6c7](https://github.com/wowo515151/crystal-developer/commit/a57a6c75573d9d68d09cb79c8aff247d20cb5c82) / [50554661973](https://github.com/wowo515151/crystal-developer/actions/runs/50554661973) |
| [D](chain-d-native.md), [SDK](chain-d-sdk-agent.md) | Declared line/coincident sites, ordered selection, strict cutoff and relative Gaussian network modes. No physical dynamics. | Native controller; `runChainD`, `inspectChainDProject` opt-in. Shared view saves success and withheld failure. | SDK [38e9d20](https://github.com/wowo515151/crystal-developer/commit/38e9d20d27da47bd6899a65dfd252d16a87675cb) / [50543541212](https://github.com/wowo515151/crystal-developer/actions/runs/50543541212); workbench [5edde3f](https://github.com/wowo515151/crystal-developer/commit/5edde3f0efb934a72e6c097ec11ea699e4d83070) / [50552450690](https://github.com/wowo515151/crystal-developer/actions/runs/50552450690) |
| [E](chain-e-native.md), [workbench](chain-e-workbench.md) | Cubic/orthorhombic cells and bounded Miller indices. Reciprocal vectors omit 2pi. No diffraction intensity. | Native controller; `runChainE`, `inspectChainEProject` opt-in. Shared view saves success or failed plane. | SDK [33dc9f9](https://github.com/wowo515151/crystal-developer/commit/33dc9f944f5a81ad6ed41746aa898bb1c06fd5df) / [50545651173](https://github.com/wowo515151/crystal-developer/actions/runs/50545651173); workbench [f317343](https://github.com/wowo515151/crystal-developer/commit/f3173435ffb1d3b558958410237451fbf99be7d6) / [50550616087](https://github.com/wowo515151/crystal-developer/actions/runs/50550616087) |
| [F](chain-f-native.md), [SDK](chain-f-sdk-agent.md) | Fixed synthetic pellet scenarios, fictional CAD 35/40 per kg accepted. Missing declarations stay unknown and unrankable. | Native catalogue/service; `runChainF`, `inspectChainFProject` opt-in. Shared view saves conditional and incomplete evidence. No market or manufacturing qualification. | SDK [5fd1d08](https://github.com/wowo515151/crystal-developer/commit/5fd1d08b80bc744ee435f4b82b9d646453e46277) / [50545387172](https://github.com/wowo515151/crystal-developer/actions/runs/50545387172); workbench [ac54b90](https://github.com/wowo515151/crystal-developer/commit/ac54b90ddde060c07e4d8b8c87c0acd01859eac2) / [50554738885](https://github.com/wowo515151/crystal-developer/actions/runs/50554738885) |
| [H4 campaign](chain-campaign.md) | Fixed synthetic finite-point manifest, duplicate references and full outcome denominator. Resume requires the original process-local handle. | Native campaign controller and shared views. Portable inspection cannot resume. No campaign SDK capability or selected-project retention is claimed here. | Views [3bfa1ba](https://github.com/wowo515151/crystal-developer/commit/3bfa1baf46fca7ba26580e304b44cc7c4099a662) / [50557490649](https://github.com/wowo515151/crystal-developer/actions/runs/50557490649) |
| [Typed graph](chain-a-graph.md) | Two fixed histogram branches, reference collection, range failure or invalid port. No ranking. | Native executor and shared views; `runChainAGraph`, `inspectChainAGraphProject` opt-in. Shared view saves selection and outcomes. | SDK [43d71ed](https://github.com/wowo515151/crystal-developer/commit/43d71ed1fe9f8df012ad96bc9441e3afea52aa26) / [50565201789](https://github.com/wowo515151/crystal-developer/actions/runs/50565201789); views [1b62fae](https://github.com/wowo515151/crystal-developer/commit/1b62fae2d69f53f48cb287cf55691b21a61d6ccc) / [50563838776](https://github.com/wowo515151/crystal-developer/actions/runs/50563838776) |
| [Synthetic ZT](chain-zt-handoff.md) | Fixed reference and boundary, phase or temperature mismatch. Uncertainty unknown, no device qualification. | Native derivation and shared views; `runSyntheticZT`, `inspectSyntheticZTProject` opt-in. Shared view saves known and unknown outcomes. | SDK [dece2a8](https://github.com/wowo515151/crystal-developer/commit/dece2a88925bc6ba23cc138e64da442208ab6d97) / [50563216374](https://github.com/wowo515151/crystal-developer/actions/runs/50563216374); views [d1505a4](https://github.com/wowo515151/crystal-developer/commit/d1505a453a72c4422bee2af15fde2129e61ad20a) / [50562169077](https://github.com/wowo515151/crystal-developer/actions/runs/50562169077) |
| [Synthetic ceramic](chain-ceramic-handoff.md) | Fixed density and isotropic elasticity declarations, with unrelaxed volume, form/phase mismatch and invalid unit controls. No measured material or strength qualification. | Native token and shared views; explicit project save retains unknown/failed outputs. `runSyntheticCeramic`, `inspectSyntheticCeramicProject` are opt-in SDK methods. | Native [d6475b3](https://github.com/wowo515151/crystal-developer/commit/d6475b3e9a95c8bbc21de23842d71630f56c14a3) / [50566014147](https://github.com/wowo515151/crystal-developer/actions/runs/50566014147); views [49850ab](https://github.com/wowo515151/crystal-developer/commit/49850ab5710d873e023cfc353a05d68850fd570b) / [50567602916](https://github.com/wowo515151/crystal-developer/actions/runs/50567602916) |

The ceramic SDK passed at
[970eb6d](https://github.com/wowo515151/crystal-developer/commit/970eb6de9807255ff367477891591f6500558b66) /
[50569931203](https://github.com/wowo515151/crystal-developer/actions/runs/50569931203).
The first profile omitted three imports. The next
[50569636621](https://github.com/wowo515151/crystal-developer/actions/runs/50569636621)
failed inspection validation because the request and host-command enums
omitted the inspection method. The accepted correction retains validation.
Direct service pre-abort is the cancellation scope. The source profile has
212 schemas and 107 methods. Production generated outputs remain stale and held.

## Source entry points

The shared views live under [apps/web](../apps/web) in the matching
`chain-a`, `chain-d`, `chain-e`, `chain-f`, `chain-campaign`,
`chain-a-graph`, `chain-zt` and `chain-ceramic` directories. The owned
workbench mounts these views through [its entry](../apps/web/owned-workbench/entry.mjs).
The [native chain sources](../packages/chains/src) contain the corresponding
controllers, services and portable codecs. The
[retention adapter](../apps/headless/src/retained-chain-evidence.ts) dispatches
the closed record owners. The SDK and agent surfaces use the
[native host](../apps/headless/src/r1-native.ts) and registry contracts.
The current source profile includes the ceramic methods. The bounded hosted
result above used isolated first-party contract generation, a synthetic Node
VM realm and in-process transport. It does not qualify production generation.

## Retention and cancellation

[Selected-project retention](extended-retained-evidence.md) and
[ceramic retention](ceramic-retained-evidence.md) preserve source, inputs,
definitions, receipts and outcomes within 16 records, 2 MiB per package and
8 MiB per project. The ceramic extension passed
[5be013d](https://github.com/wowo515151/crystal-developer/commit/5be013d2bc03547dff8c49e5d863c771b2bab966) /
[50569033328](https://github.com/wowo515151/crystal-developer/actions/runs/50569033328).
The prior ZT/graph extension passed
[a16c8b5](https://github.com/wowo515151/crystal-developer/commit/a16c8b5a605543ebe45a48b9d8769f1dcb49fb47) /
[50566272212](https://github.com/wowo515151/crystal-developer/actions/runs/50566272212).
Imported evidence grants no native handles, cache seeds, replay, source fetch
or material joins. The [native CAS contention](native-cas-contention.md)
check covers one same-preimage competition and explicit retry, not all races
or quota behavior.

Cancellation scopes vary. Campaign cancellation and resume are process-local.
D/E/F/A parity checks do not establish production in-flight cancellation.
Graph checks direct-service pre-abort and immediate abort. Ceramic checks direct
pre-abort only. ZT additionally checked whole-bridge closure with one pending
request in an in-process test transport after real calculation completed.
[bc6f02e](https://github.com/wowo515151/crystal-developer/commit/bc6f02e49d23617961a3c8de8ed2272f95cb3dba) /
[50564719507](https://github.com/wowo515151/crystal-developer/actions/runs/50564719507)
observed occupied slots until settlement and a withheld late response.
This does not qualify individual-request cancellation, CPU preemption or worker
termination. SDK tests use isolated first-party native contract generation and
a synthetic Node VM realm. They do not qualify production isolation or the
full WorkbenchSession.

## Held molecular paths

The [parser-frame diagnostic](https://github.com/wowo515151/crystal-developer/actions/runs/50567532630)
at [a6f8878](https://github.com/wowo515151/crystal-developer/commit/a6f88789905c3584891c62d50d2e139dbdb0fbcb)
observed the explicit parser frame for two fixed fixtures. Raw XYZ remained
false. The earlier fixed-water consistency probe and this diagnostic have
separate scopes. The [new MMFF94 handoff](chain-b-fixed-coordinate-handoff.md)
at [28a83f6](https://github.com/wowo515151/crystal-developer/commit/28a83f679d8eb0f5dd8338b76898b6ece05131b0) /
[50569569138](https://github.com/wowo515151/crystal-developer/actions/runs/50569569138)
failed its 1e-8 consistency criterion. The source-only review found no wrapper
readback of the field positions, types or mapping. Molecule coordinates alone
cannot establish what the force field consumed. Cause remains unknown.
The handoff is unavailable. No rerun or fallback is authorized for this
investigation. H4 owns the separate bounded SLME native handoff. No broad
identity, conformer, quantum or physical admission follows. The production compiler, generated distribution and other held paths
remain outside this index's qualification scope. The full 95-task and HS
acceptance criteria remain open.
