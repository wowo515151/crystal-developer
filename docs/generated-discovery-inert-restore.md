# Native generated-discovery package restoration

**Experimental and unqualified.** Hosted run 50862249047 failed during combined verification. Run 50862602459 passed canonical verification and failed the mandatory exercise. The internal failure cause is unknown. Source review found an undeclared assertion variable, corrected separately; that finding does not establish the CI failure cause.

The opt-in `restoreGeneratedDiscoveryPackageInert` entry from
`packages/sdk/src/generated-discovery-restore.ts` with an owned project store,
the original package text, and explicit new-project, pack, input and cancellation
options. The shared project service checks compatibility before committing.

The restored records remain untrusted evidence from the original project.
Restoration does not issue a live campaign handle, resume work, execute code,
or establish scientific qualification. Replay readiness is blocked when no
current dependency inventory is supplied. The hosted restore test is intended to exercise
synthetic evidence, malformed paths, oversize input, cancellation and attempted
reuse of imported evidence as authority.
