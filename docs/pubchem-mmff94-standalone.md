# PubChem MMFF94 standalone

From the source directory run `node scripts/serve-pubchem-mmff94.mjs` and open the printed loopback address. The solver-first page searches the maintained PubChem client by name, formula or CID. Choose a distinct match, prepare its identity and inspect the input. Run requires a separate action.

The host never downloads or installs solver assets. The existing pinned DataViewer staging process must provision `assets/solvers/openchemlib.js` and `resources.json` before the run control is enabled. Follow project security authority for any staging. Provider errors, unavailable identity, unsupported input and solver/parameter failures remain distinct.

The selection uses provider SMILES and asks OpenChemLib to generate its own conformer. It does not preserve the PubChem SDF coordinates or establish chemical equivalence, parameter coverage, accuracy or redistribution rights. Cancellation terminates the active worker and suppresses stale responses.
