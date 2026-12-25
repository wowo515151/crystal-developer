# Native campaign custody

The internal `NativeCampaignLedger` records project-bound campaign intent and
checkpoint custody through the existing project session and revision CAS.
It has no public R2 command, job scheduler, solver or scientific admission.
Finalization and integrity-failure adjudication remain unsupported until
native scheduling and integrity authority are available.

The host supplies the reviewed profile resolver, clock and unique IDs.
Creation checks the requested profile hash and input revision against the
resolved profile and current project input. The pinned project revision hash
binds the complete input snapshot, including any ProductSpec, conditions,
economic scenario and constraints present in it. Callers must establish
those fields through their native input contract. The recorded wall budget
and study limit express caller intent. They do not authorize jobs or establish
a preregistered scientific budget.

Commits bind the batch ID, idempotency key, expected checkpoint and run ID.
An identical retry returns its original event. Conflicting requests fail.
Every retained project revision must preserve the earlier campaign prefix.
Removed, reordered or rehashed replacement history is rejected, and a
previously used campaign ID cannot be recreated.
The ledger verifies references against stored project runs and artifact
summaries, and checks input, pack, seed and model bindings. A committed run
count counts distinct stored references, including failed runs. Candidate
evaluations, CPU time and scientific coverage remain unknown. Pre-existing
or imported internally consistent runs establish custody only. Hash chains
detect inconsistent changes and do not authenticate execution or imported
scientific claims.

Pause and interruption record ledger state only. No jobs are started,
cancelled or resumed by this component. Resume checks the original dependency
pins and absolute deadline. An elapsed deadline records exhaustion when a
transition is requested. A sampled clock check follows event hashing and
precedes the asynchronous CAS. Persistence completion before the deadline is
not guaranteed. A rejected late mutation can be followed by an exhaustion
transition. Terminal histories cannot reopen.

For recovery across sessions, retain the campaign ID, checkpoint number and
checkpoint hash from inspect in the host's independent record. Pass all three
to resumeCheckpoint on the reopened ledger. It checks the verified head before
resolving dependencies or recording exhaustion. A branch with the same event
count and different content conflicts. Keep the legacy sequence-only transition
for live sessions. A digest copied from the same imported project cannot
establish trusted origin. Resuming custody grants no execution capability.

The isolated checker uses synthetic stored run metadata and the real owned
memory project store. It checks custody, CAS, idempotency, deadline,
dependency changes, malformed imports and unsaved fallback. It executes no
scientific study and does not qualify the public runtime.
