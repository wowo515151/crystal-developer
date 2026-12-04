# CAFES-QM9 staged molecular field data

Source dataset: Tenghui Li and Chong Sun, *CAFES-QM9: A Molecular Dataset with DFT and CCSD Electronic Properties*, version 1.0.0 (2026), Zenodo, <https://doi.org/10.5281/zenodo.23068308>. The record is licensed under CC BY 4.0. Cite the associated paper as requested by the dataset record: Li and Sun, *Automated Many-Body Simulations of Strongly Correlated Systems Using a Correlation-Aware Agentic Framework* (2026), arXiv:2610.00943, <https://doi.org/10.48550/arXiv.2610.00943>.

The staged catalogue is a derived, bounded selection from this dataset, not the complete dataset. It includes one lowest-numeric-frame sample for each of the 100 distinct molecule IDs in the first shard. These retained samples span 59 exact atom-count formulas. The source dataset describes 500 molecule identities across five shards; this viewer index does not claim coverage of the other four shards.

Each catalogue entry retains its own source molecule ID and sample frame, HF/CCSD geometry, RHF MO coefficients, source MO energies and occupations, AO ordering/phase metadata, resolved def2-SVP basis definition, and spin-summed unrelaxed CCSD 1-RDM. The separately supplied DFT geometry is not substituted. For example, `qm9_000001:frame-000217` is CH4; `qm9_000184:frame-000226` is CF4; and `qm9_000214:frame-000246` has formula C6H6. A formula search may return distinct source isomers and does not resolve a chemical name.

The browser evaluates the supplied Gaussian basis and stored coefficient/density arrays on a bounded grid. It performs no SCF, geometry optimization, or wavefunction solve. Derived grids are approximate display sampling of those source functions; their spatial and field units remain Bohr-based and are stated in the UI and export.

Changes: selected one frame per molecule from the first source shard and converted the retained arrays and basis metadata to portable JSON payloads, evaluated in the viewer without a solver. The original shard is not included. Source data attribution and exact sample identity remain in the library manifest and each dataset export.
