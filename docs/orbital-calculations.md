# Orbital reference calculations

The viewer's calculated reference library contains original numerical results,
not downloaded orbital maps or measured electron clouds. `orbital-pipeline/prepare.py`
acquires five exact official binary wheels and checks their SHA-256 digests before
an isolated, dependency-free-resolution install on a standard GitHub-hosted runner.
`generate.py` refuses workstation execution before importing scientific packages.

Five neutral, closed-shell molecular references use fixed PubChem3D coordinates:
water, methane, ammonia, carbon dioxide and benzene. Hydrogen uses an explicitly
original idealized 0.74 Å H–H geometry because PubChem has no 3D conformer for it.
PySCF 2.15.1 performs
restricted Kohn-Sham B3LYP/6-31G* calculations. There is no geometry optimization.
The actual coordinate response URL/hash, software versions, convergence, energy,
electron count and orbital orthonormality diagnostics accompany every dataset.

The library provides available HOMO-1, HOMO, LUMO, LUMO+1 amplitudes and total
occupied electron density. PySCF's established `cubegen.orbital` and
`cubegen.density` evaluate the fields on 64×64×64 grids. Coordinates in CUBE are
in bohr; amplitude is in bohr^(-3/2), and density in electrons/bohr³. Each compressed
file and decompressed scalar field has its own SHA-256. The atoms shown with a
field are the matching calculation geometry, not a differently oriented search hit.

A periodic diamond reference derives its conventional cubic cell from the
validated Alexandria diamond record `agm003844302`. The source primitive cell,
used under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/), is credited to
Alexandria, [Cavignac et al. (2026)](https://doi.org/10.1088/2515-7639/ae6620).
The calculation discloses the conventional-cell transformation and new computed
field; see the provider's [license and attribution page](https://alexandria.icams.rub.de/about.html).
The source space-group identity and tetrahedral neighbour geometry are independently checked
by the search client. The periodic calculation uses Gamma-point LDA/VWN, GTH-SZV,
GTH-PADE pseudopotentials and a 25³ FFT mesh. Its field is **valence** electron
density: carbon core electrons are not included. The conventional-cell transformation,
fixed geometry and all approximations are disclosed rather than treated as measurement.

Signed phase, an individual orbital's squared amplitude, occupied electron density,
and pseudopotential valence density are different quantities. A virtual orbital's
probability is not ground-state electron density. Kohn-Sham eigenvalue differences
are not measured excitation energies. Finite basis/grid and Gamma-only periodic
results are reference visualizations, not independently validated research predictions.

The overlap-matrix electron count checks wavefunction normalization. Finite-grid
density quadrature is also reported as a resolution diagnostic, not silently used
to renormalize the field. Original project numerical outputs follow the project MIT
license; cited public source geometry and retained scientific tool notices remain separate.

The manual `orbital-reference.yml` workflow checks the scientific path without
publishing a site; it returns metadata JSON only. The Pages workflow generates the
same fields before packaging, then tests and inventories the exact published artifact.
No Python wheels or scientific dependencies are installed on the workstation.

Primary documentation: [PySCF DFT](https://pyscf.org/user/dft.html),
[PySCF cube generation](https://pyscf.org/pyscf_api_docs/pyscf.tools.html),
[periodic cells](https://pyscf.org/user/pbcgto.html), and
[orbital database research](orbital-sources.md).
