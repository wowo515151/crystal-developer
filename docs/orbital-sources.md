> Historical research note, superseded for this upgrade by `electronic-pipeline/acquire.py` and source-bound acquisition reports. The active release acquires existing data and locked historical fields; it does not install, build or run solvers. Materials Cloud API metadata now verifies CC BY 4.0 for record 8sbz4-6ng07. Earlier blank-rendered-license and proposed-new-calculation statements below describe that earlier review, not current instructions or acceptance.

# Orbital and electron-density source research

Reviewed 2 December 2026. This note records source feasibility for the existing DataViewer without changing app code or importing scientific payloads. Public source content was treated as untrusted until cross-checked against the source's own pages and official software/API documentation.

## Water orbitals: real source, but terms do not authorize reuse

CompChem's [water calculation page](https://compchem.jp/db/water/b3lyp--6-31g-d/) lists actual 3D Gaussian Cube grid files for HOMO, LUMO, HOMO-1, and LUMO+1. It reports neutral singlet H₂O, B3LYP/6-31G(d), Psi4 1.10, optimized geometry, HOMO 1B1 at −7.9242 eV, and LUMO 4A1 at +1.7035 eV. The page says each cube contains orbital values over a grid and displays signed isosurfaces ±0.030 a.u.

The page lists these static file URLs (recorded as source references only):

- HOMO: <https://compchem.jp/db/water/b3lyp--6-31g-d/homo.cube.gz>
- LUMO: <https://compchem.jp/db/water/b3lyp--6-31g-d/lumo.cube.gz>
- HOMO-1: <https://compchem.jp/db/water/b3lyp--6-31g-d/homom1.cube.gz>
- LUMO+1: <https://compchem.jp/db/water/b3lyp--6-31g-d/lumop1.cube.gz>

The linked [input file](https://compchem.jp/db/water/b3lyp--6-31g-d/input.dat) confirms the final calculation requests a returned wavefunction, orbitals [4, 5, 6, 7], 0.25-bohr grid spacing, and 4.0-bohr overage. [Official Psi4 documentation](https://psicode.org/psi4manual/1.10.x/cubeprop) confirms cubeprop's orbital task stores ψ(r) values and that grid spacing and overage are in bohr. This is a real calculation-derived signed molecular orbital field, not an atomic cartoon.

**Reuse restriction:** CompChem's [terms, section 2](https://compchem.jp/terms/) reserves rights in site content, including calculation results, and prohibits unauthorized copying, republication, and redistribution. The CC BY 4.0 exception names only `/db/dataset.csv` and `/db/dataset.json`; the individual cube files are not included. The [education-data page](https://compchem.jp/data/) summarizes reusable tables, not cube files. Do not fetch, mirror, or include the CompChem cube files in the viewer unless separate rights are provided. No owner contact/request was authorized.

The CompChem source has no listed total-density cube for this water calculation; its input asks for orbitals only. Its molecular calculation-result table may be used under the stated CC BY 4.0 conditions, but that table is scalar records, not orbital volumes.

## Public computation API

MolSSI's [QCArchive quickstart](https://docs.qcarchive.molssi.org/quickstart/record_retrieval.html) documents unauthenticated guest read access on `https://qcademo.molssi.org`; its example record 1 is H₂O, Psi4 HF/STO-3G, with `wavefunction='all'`. The docs have an internal inconsistency later calling that example helium, so treat the sample carefully. [Singlepoint record API docs](https://docs.qcarchive.molssi.org/user_guide/qcportal_reference/records/singlepoint.html) describe stored compressed wavefunction objects and the record wavefunction data route. This could provide basis/wavefunction coefficients but not a ready volume: the data would need decoding and sampling. The actual public endpoint response, browser CORS, current wavefunction retention, and license for redistribution were not verified. No data was retrieved.

## Periodic electron-density lead

The Zenodo [ChargeFlow dataset release](https://zenodo.org/records/19211405) (DOI `10.5281/zenodo.19211405`) explicitly lists **CC BY 4.0** and includes actual `targets_dft_density` archives for 42 special diamond-defect samples and 54 multisite diamond-defect samples. The record lists `special_diamond_defects_targets_dft_density.tar.gz` (199.1 MB; publisher-listed MD5 `e772c8f0b1303dcfd1d938ea2f150f44`) and `multisite_diamond_defects_targets_dft_density.tar.gz` (693.3 MB; publisher-listed MD5 `faf8afb6dcdb1ebca6682dc8d9ef9831`). The [package README](https://zenodo.org/records/19211405/preview/README.md?include_deleted=0) identifies files ending in `targets_dft_density.tar.gz` as ground-truth DFT charge densities. The listed MD5 values are Zenodo record metadata only; no bytes were retrieved or verified.

The associated [ChargeFlow manuscript](https://arxiv.org/abs/2603.23943) describes the targets as VASP/PBE total electron density on native periodic real-space grids, with units e/Å³, a 520 eV plane-wave cutoff, and variable grid dimensions by structure. It states spin density and magnetization are not modeled. Charged defect cells use NELECT adjustment and a uniform compensating background. These are electron-density ρ(r) grids, not signed orbitals ψ(r), ELF, or density-difference fields.

This is a useful openly licensed periodic **defect** density source, not a pristine diamond reference and not a single CUBE. The archive member/grid representation, lattice metadata linkage, and charge-state mapping were not inspected, so the viewer should not assume a parser or record mapping from these listing-level facts alone. No archive was downloaded.

Materials Cloud Archive record [10.24435/materialscloud:1p-1m](https://archive.materialscloud.org/records/8sbz4-6ng07) has an archive preview listing 3D `charge_density.cube` files for crystalline aluminum and alpha-alumina, alongside QE provenance. The README says these are charge-density calculations with neutral and core-hole cases. The Al file is listed at 44.4 MB and Al₂O₃ at 33.2 MB in the [archive file preview](https://archive.materialscloud.org/records/8sbz4-6ng07/preview/PublicationData_v2.zip?include_deleted=0).

This is only a discovery lead: the record's rendered Licenses section is blank. Materials Cloud says [data-file reuse follows the license chosen for each data object](https://archive.materialscloud.org/information), so verify the record-level license before any republication. The raw cube's exact units, pseudopotential/all-electron convention, grid header, and direct individual-file URL also remain unverified. No small, license-confirmed diamond charge-density cube was found in this review. Materials Project documents [CHGCAR-based electron-density volumes](https://docs.materialsproject.org/methodology/materials-methodology/charge-density), but its API route is not a no-key choice. NOMAD documents public raw-file APIs for published uploads, but a specific published diamond upload with accessible CHGCAR and reuse rights was not identified.

## Keep the fields scientifically distinct

- A molecular orbital is ψ(r), may be positive or negative, and is not electron density.
- Electron density ρ(r) is nonnegative and should be identified as total, spin, valence, or other density as appropriate.
- ELF is a dimensionless localization function, not electron density.
- Partial charge and density-difference fields are distinct from total ρ(r), and may be signed.
- Analytic hydrogenic orbitals can be shown as a clearly labeled atomic teaching model; they cannot stand in for calculated molecular orbitals.

For a public viewer, attach field type, calculation method, basis or pseudopotential, units, geometry, dataset DOI/source, license, and the signed/unsigned color convention to every volume.

## Recommended route for water HOMO/LUMO

No license-confirmed ready-made water HOMO/LUMO cube pair was established in this review. CompChem has a well-described water calculation, but its cube files are outside its explicit CC BY table-data exception. QCArchive could expose basis/wavefunction data, but its demo-record reuse terms were not established and it would still require decoding and grid generation. The cleanest path is a new calculation in the already reviewed hosted-only, pinned quantum-chemistry workflow, then publishing the newly generated scientific fields with method, basis, geometry, grid, and provenance metadata. The parent agent plans that route for molecular fields and a periodic diamond valence-density field. ChargeFlow may separately inform or supply licensed defect-density examples if its archive representation is later reviewed.

## Acquisition status

Only public documentation and source-page metadata were read. No scientific payload, executable, library, or source code was downloaded; no app, pipeline, or existing source files were modified. No payload hashes exist. A CC BY 4.0 periodic DFT total-density dataset is identified at record level, though its archive internals are not assessed. The water HOMO/LUMO route is a new calculation in the reviewed hosted-only workflow. Do not contact the CompChem owner or fetch its cubes without authorization.
