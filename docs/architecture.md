# Implementation boundaries

The study source is authoritative. Strict TypeScript compiles in a compiler
Worker; emitted JavaScript runs in a dedicated bounded QuickJS Worker. Host
objects, DOM access, network authority and arbitrary module installation never
enter the guest. A schema-validated asynchronous bridge owns capabilities.

The scientific core is shared by UI and agents. React, Monaco, 3Dmol and view
libraries stay out of core/SDK packages. Data-only views consume immutable
artifacts after guest disposal. A static GitHub Pages deployment serves the
same method registry, schemas and browser protocol documented for automation.

Run IDs, source revision/hash, limits, model/data identities and diagnostics
must survive in an inspectable run manifest. Cancellation terminates work and
rejects late messages. Prior artifacts require explicit run-local rebinding.
Unknown scientific properties, missing process coverage and incomplete cost
categories remain explicit; they are never favorable zeros.

## Checkpoints

The development ledger retains every prerequisite, check, workflow identity,
artifact and unresolved risk. A task passes only on observed acceptance
evidence. A frozen deployed release and independent campaign package inspection
are required at completion. Synthetic integration results are labeled as such.

## Hosting and supply chain

Dependency execution occurs in bounded hosted jobs with read-only repository
permission. A separate Pages job receives only narrowly required deployment
authority. Fork/PR output does not deploy. Package lock/integrity, action SHA,
toolchain/runner identity, notices and artifact inventory accompany releases.
Installer output is data, never instructions to the controller.

The initial exact Monaco/compiler/QuickJS/Vite combination must be demonstrated
by the R0 compatibility spike; selecting a package version is not that evidence.
