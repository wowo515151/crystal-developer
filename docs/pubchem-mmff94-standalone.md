# PubChem MMFF94 standalone

The [standalone host](../scripts/serve-pubchem-mmff94.mjs) serves the solver-first
page on loopback. It searches the maintained PubChem client by name, formula or
CID. Choose a distinct match, prepare its identity and inspect the input. Run
requires a separate action in the reviewed hosted environment.

The host never downloads or installs solver assets. The existing pinned
DataViewer staging process provisions `assets/solvers/openchemlib.js` and
`resources.json` on the reviewed hosted runner. Do not stage these assets on
the workstation. Provider errors, unavailable identity, unsupported input and
solver/parameter failures remain distinct.

The selection uses provider SMILES and asks OpenChemLib to generate its own conformer. It does not preserve the PubChem SDF coordinates or establish chemical equivalence, parameter coverage, accuracy or redistribution rights. Cancellation terminates the active worker and suppresses stale responses.

For source-module SDK, agent, replay and generated-geometry examples see
[native MMFF94 entrypoints](mmff94-native-entrypoints.md). Local solver
execution and local foreign-code acquisition remain prohibited.
