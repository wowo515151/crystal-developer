# Periodic band source selection (CD064/067)

This SDK/headless route exposes a fixed, offline source inventory for exact target IDs `JVASP-1002`, `JVASP-48`, `JVASP-5`, and `mp-149`. It is a source-selection and evidence-triage aid. It does not retrieve bytes, invoke a provider, validate energies, or admit a model.

Use the CLI with `node scripts/inspect-periodic-band-sources.mjs source-first all` or select one exact target with `record-first mp-149`. The serialized agent method is `catalogue.periodic-band-source-selection`, protocol version 1, with one `{mode,targetId}` argument. `targetId: null` means inspect source choices across the four fixed target IDs. It does not mean formula matching.

## Screened source evidence

| Source | Evidence and terms | Why it is not enrolled |
| --- | --- | --- |
| Materials Cloud MC2D v3 | The archive description says band structures exist for a subset, and names CC BY 4.0. The MC2D index page describes 2,702 entries and exposes structure/property APIs. | No exact target membership or small member identity was established; orbital/site projections are not documented in the reviewed description. No bytes acquired. |
| Bulk rutile LDA/BZW paper | An open paper reports a 2.95 eV indirect Γ→R gap, a 3.05 eV direct Γ gap, lattice parameters and qualitative O 2p–Ti 3d valence hybridization. | Useful phase-specific numerical screening context, but its method and exact task identity are not matched to the retained selection. It provides no site-resolved projection state. |
| Bulk graphite GW Table III | The open paper reports four π-band GW eigenvalues and a separate 3NN TB-GW fit at K, H, M, and Γ. | Energy reference is not specified in the inspected table text. TB-GW is a fit to GW, not an independent prediction; no orbital weights are supplied. |
| TU Wien graphite Figures 4 and 5 | Record states CC BY 4.0 for data. Figure 4 lists direct PBE, interpolated PBE, and GW0 Wannier steps; Figure 5 lists a PBE bilayer graphite CSV with pz/sp2 columns. | Referenced member readers were inaccessible; no retry or alternate route was used. Figure 5's bilayer phase is not bound to the retained bulk target. Figure 4 plot offsets are not Fermi levels. |
| NTU published PROCAR excerpt | A university article page includes an indexed PROCAR image description with one k/band state and aggregate per-ion s/p/d rows. | The original PROCAR/EIGENVAL files are unavailable; this is one figure excerpt, not an enrolled band dataset. The page has no established reuse license. Calculation identity, site species, spin, and energy zero are unresolved. |
| 2DMatPedia v3 | Its paper describes 2D structures and band-structure calculations and identifies a JSON collection. | Member-level reuse terms, target membership, and site/orbital projections were not established from the reviewed page. No bytes acquired. |
| AFLOW band JSON | AFLOW documentation and examples expose band JSON. Its published terms restrict use to scientific, academic, and non-commercial purposes. | Project-use scope and per-site/orbital projection records are not established. No data acquired. |
| Matbench Discovery | The v1 data-file record declares CC BY 4.0 and describes a crystal-stability benchmark with structures and energy/force/stress/moment data. | Not a documented k-resolved band or projection source. |
| OMDB-GAP1 | Dataset description identifies a materials set and band-gap values. | Not a documented k-resolved band or projection source. |
| QMOF | Reviewed download description lists geometries and scalar properties including gaps. | Not a documented k-resolved band or projection source. |
| Materials Project API | Its electronic-structure documentation describes band-structure retrieval. | No authorized credential or exact locally supplied `mp-149` bytes are available. This route does not contact the API or request credentials. |

The existing three JARVIS rows remain under their exact prior hold: article 12473168 / DOI `10.6084/m9.figshare.12473168.v1` has a DataCite CC-BY declaration but null Figshare license fields; member rights and redistribution are not established; archive members remain unopened. The prior storage-redirect failure applies only to file 23102750. The C and TiO2 directories remain uninspected. This route neither repeats that request nor exposes an archive-open action. The `mp-149` row has no supplied, digest-pinned local band input and no credential-backed acquisition.

## Read-only use and limits

Every result states `inputBytes: not-supplied`, `scientificValidation: not-performed`, and `admission: none`. Exact IDs are required; unknown IDs and extra fields fail. Source-first and record-first are display modes over the same fixed inventory. Neither mode grants a source license, proves a dataset member, validates structure/site order/method/spin, or establishes an independent energy-vector comparison.

The inspector also returns digest-pinned published numeric screening anchors from `.runtime/cd067-published-anchor-facts-20261228-v1/observations.json` (SHA-256 `f75f6631b61e3ba3fc0ed05fbe127ebc3a3551ec7314a90a3009745b3c96e708`). This source data is separate from each source-selection row's status and is exposed as `publishedScreening`; the result always has `projectScore: null`, `scientificValidation: not-performed`, and `holdoutAdmission: none`.

For Si targets `JVASP-1002` and `mp-149`, the inspector shows the cited Gamma/X/L level values and computes selected GW minus quoted-experiment differences in meV: Soininen GW-J40 `[-190, 20, -100]`; Kang GW-GPP `[-50, 160, 60]` for Gamma15c, X1c, L3c. L1c is excluded because two experimental alternatives are reported; X1c is distinct from the indirect minimum. A separate Qiao et al. orbital scalar anchor records total CBM PAO projectability `0.83` for 3s/3p and `0.99` for a regenerated pseudopotential adding 3d. The 0.16 difference is not a d fraction or individual-site weight. The referenced Materials Cloud archive member is 15.2 GiB and remains unopened.

For `JVASP-5`, the inspector keeps the printed GW direct R gap (4.45 eV) separate from the Gamma-to-R indirect gap (3.34 eV); rounded R levels yield 4.46 eV. For `JVASP-48`, it reports the published graphite K valence-band separation (ARPES 0.71 ± 0.015 eV; GW 0.71 eV; LDA 0.62 eV). These are reference facts and screening arithmetic only.

The rutile screen also exposes Ekuma and Bagayoko's open LDA/BZW bulk calculation: indirect Γ→R gap 2.95 eV, direct Γ gap 3.05 eV, `a=4.65 Å`, `c=2.97 Å`, oxygen internal parameter `u=0.3051`, and bulk modulus 215 GPa. The abstract identifies non-relativistic ground-state LDA with an LCAO basis and reports O 2p–Ti 3d hybridization in the valence bands. This is phase-specific numerical context only; it does not establish a shared geometry, functional, task, spin, or site-projection match with `JVASP-5`.

Table III in the same paper supplies row 16 (valence top) and row 17 (conduction bottom) at Γ, X, R, Z, M, A, with the Fermi energy at Γ set to zero. The inspector retains those exact rows and computes same-point differences `[3.046, 4.554, 3.874, 5.297, 3.662, 3.964] eV`; the independent Γ-to-R extrema difference is `2.950 eV`. It separately shows the experimental room-temperature cell used for the electronic calculation (`a=4.59373 Å`, `c=2.95812 Å`, `u=0.3053`) and the optimized cell (`a=4.6538 Å`, `c=2.9697 Å`, `u=0.3051`). These cell roles remain distinct from the retained record's geometry.

For bulk AB graphite, Grüneis et al. Table III reports GW π1–π4 values at K, H, M and Γ, plus a distinct TB-GW fit. At K the printed GW tuple is `[-0.736, -0.025, -0.025, 0.917] eV`; at H it is `[0.020, 0.020, 0.025, 0.025] eV`. Printed-precision arithmetic gives a K π1-to-π2 separation of 0.711 eV, a K π2/π3 degeneracy, an H π2-to-π3 splitting of 0.005 eV, and H π1/π2 and π3/π4 degeneracies. Table text does not state its energy zero, so values are shown as printed and are not shifted to an assumed Fermi reference. The separate TB-GW rows are identified as a fit to GW. These values are not site/orbital projection weights.

The TU Wien record describes Figure 4's direct PBE step 6, interpolated PBE step 5, and separate GW0 Wannier step 4. Its PBE/GW plotting offsets (6.700/6.894 eV) were chosen to place the Dirac point at K at zero and are explicitly not OUTCAR Fermi energies. Figure 5 describes a bilayer graphite PBE path and an indexed CSV with pz/sp2 weights. That member remains unreadable and transfer-held; no numeric CSV values are displayed. The page states CC BY 4.0 data terms, MIT script terms, and that POTCAR is excluded under VASP licensing. Nothing was retrieved from the archive.

For the silicon context, the inspector also surfaces the NTU page's indexed PROCAR image description as partial printed facts. It reports 8 k-points, 16 bands, 2 ions; k-point 1 `(0.5, 0.5, 0.5)` with weight `0.125`; band 1 at `−3.53234595 eV`, occupation 2; and the printed aggregate s/p/d/total rows in thousandths of raw weight: ion 1 `[221, 13, 0, 234]`, ion 2 the same, printed sum `[442, 26, 0, 468]`. The EIGENVAL figure rounds to `−3.532346 eV`; displayed row and column totals agree. No spin, energy zero, per-m orbital values, ion species, or project score is inferred. The accompanying text says silicon primitive cell, but the EIGENVAL header says `Li32Si32`; prose says 40 k-points at weight `.025`, while both shown excerpts report 8 at `.125`. Those conflicts and unavailable original parent files block calculation identity and exact task binding. The remaining projection outside the printed channels is left unassigned. This is not an admitted example.

Primary references screened:

- [Materials Cloud MC2D index and REST/API description](https://mc2d.materialscloud.org/)
- [B2FIND MC2D archive description and record-specific CC BY 4.0 declaration](https://b2find.eudat.eu/dataset/5f9d86f9-efae-52f6-8f0a-d82593fd5e8b)
- [2DMatPedia paper and data-record reference](https://www.nature.com/articles/s41597-019-0097-3)
- [AFLOW documentation and terms](https://www.aflowlib.org/documentation/)
- [Matbench Discovery benchmark](https://matbench-discovery.materialsproject.org/) and [v1 data-file record with rights metadata](https://datasetcatalog.nlm.nih.gov/dataset?q=0000630956)
- [OMDB dataset description](https://omdb.mathub.io/dataset/)
- [QMOF data download description](https://docs.materialsproject.org/apps/explorer-apps/mof-explorer/downloading-the-data)
- [Materials Project API examples, including silicon mp-149 band structures](https://docs.materialsproject.org/downloading-data/using-the-api/examples)
- [Qiao et al., silicon PAO projectability](https://arxiv.org/pdf/2303.07877) and [the referenced Materials Cloud archive record](https://archive.materialscloud.org/records/jwgcf-wv697)
- [NTU VASP article with PROCAR/EIGENVAL figures](https://www.cc.ntu.edu.tw/chinese/epaper/0047/20181220_4709.html)
- [Ekuma and Bagayoko, open bulk-rutile LDA/BZW reference](https://arxiv.org/abs/1011.1315)
- [Grüneis et al., graphite GW and TB-GW Table III](https://arxiv.org/pdf/0808.1467)
- [TU Wien graphite data record and figure descriptions](https://researchdata.tuwien.at/records/v573m-dsx73)
- [Scoped TU Wien Figure 4 screening observation](../.runtime/cd067-graphite-tu-wien-20261228-v1/reference.json), SHA-256 `55e5f24f7c7724fe5a6acb6475c3f4d65711d779befae162be8f0858db08be8b`
- [Scoped TU Wien Figure 5 phase/projection metadata observation](../.runtime/cd064-graphite-tu-wien-fig5-20261228-v1/projection.json), SHA-256 `d1c20e646f65467628791772a1eae9a8d4ce8d1e3d4dc2378200d8984e983fde`
- [Scoped local NTU figure-fact observation](../.runtime/cd064-ntu-printed-projection-20261228-v1/state.json), SHA-256 `5791fa77ca91ee54e97adf7f5bfd8373bc89cc992bbbbbf0ecdf8aff890ae00`
- [Independent compiled published anchor observations](../.runtime/cd067-published-anchor-facts-20261228-v1/observations.json) (digest above)

Static adversarial coverage checks exact identity, unknown candidate rejection, added-field rejection, held-source status, and native/serialized-agent parity. These tests do not start a server or perform network access.
