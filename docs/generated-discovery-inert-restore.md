# Native generated-discovery package restoration

The opt-in `restoreGeneratedDiscoveryPackageInert` entry in
`packages/sdk/src/generated-discovery-restore.ts` accepts an owned project
store, package text, and explicit new-project, pack, input and cancellation
options. It checks generated evidence and uses the shared project import/CAS
service. Generic project input identity is checked independently of the R1
cost-study schema. The existing R1 startup path retains its cost-scenario guard.

Restored records remain untrusted evidence from the original project. Restoration
does not issue a live campaign handle, resume work, execute code, or establish
scientific qualification. No current replay inventory is supplied by this entry.

The bounded hosted synthetic roundtrip passed at source
`7590b1612fcc086c27fe1d29654eced52b0e511a`, run 50865697021. It covers
generic empty inputs, R1 rejection, identity mismatches, collision, cancellation,
invalid paths, oversize input and attempted reuse of imported evidence.
Earlier runs 50862249047, 50862602459, 50863112468, 50863430849 and
50864549090 remain historical failures. Their internal causes are not established.
The last diagnostic identified a restore-phase failure; source review found the
fixture's R1-only input assumption. This result does not qualify replay,
persistent browser storage, physical models or the full task.
