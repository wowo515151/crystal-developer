# CAFES-QM9 staged molecular field data

Source dataset: Tenghui Li and Chong Sun, *CAFES-QM9: A Molecular Dataset with DFT and CCSD Electronic Properties*, version 1.0.0 (2026), Zenodo, <https://doi.org/10.5281/zenodo.23068308>. The record is licensed under CC BY 4.0. Cite the associated paper as requested by the dataset record: Li and Sun, *Automated Many-Body Simulations of Strongly Correlated Systems Using a Correlation-Aware Agentic Framework* (2026), arXiv:2610.00943, <https://doi.org/10.48550/arXiv.2610.00943>.

The staged record is a derived, bounded selection from this dataset, not the complete dataset.

This first fixture contains source molecule `qm9_000001`, sample frame `qm9_000001:frame-000217` (CH4), selected as the lowest numeric frame for that molecule in the first shard. It retains the source HF/CCSD geometry, RHF MO coefficients, source MO energies and occupations, AO ordering/phase metadata, resolved def2-SVP basis definition, and spin-summed unrelaxed CCSD 1-RDM. The separately supplied DFT geometry is not substituted.

The browser evaluates the supplied Gaussian basis and stored coefficient/density arrays on a bounded grid. It performs no SCF, geometry optimization, or wavefunction solve. Derived grids are approximate display sampling of those source functions; their spatial and field units remain Bohr-based and are stated in the UI and export.

Changes: selected one frame from the source shard, converted the retained arrays and basis metadata to a portable JSON payload, and evaluate that payload in the viewer without a solver. The original shard is not included.
