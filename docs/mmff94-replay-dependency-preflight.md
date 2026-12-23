# MMFF94 replay dependency preflight

`node scripts/check-mmff94-replay-dependencies.mjs` is an inert source and
installed-asset check from the repository root. It reads the fixed replay pin
declaration and the registry's direct static imports without importing either
module. It checks source-file presence and, when the two fixed OCL assets are
already present, their expected size and SHA-256. It exits nonzero for a missing
source or missing/mismatched asset. It never acquires assets or runs a solver.

The report identifies direct registry imports outside the replay's selected
source pins. These can affect native selection because its entrypoint imports
the registry. This check does not bind their contents or inspect their
transitive or dynamic imports. It does not inspect Node or OS libraries. A
successful preflight therefore does not establish full execution readiness or
exact-version reproducibility. The native replay service separately checks its
declared source, executable and asset pins before and after explicit execution.

Existing baselines remain inspectable under their original limited pin scope.
No preflight upgrades an old baseline or grants execution authority. Full
import-closure and OS-library identity remain unbound.
