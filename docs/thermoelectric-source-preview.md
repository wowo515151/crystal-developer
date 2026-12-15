# Thermoelectric source preview

This read-only panel previews one retained source record: teMatDb v1.1.6a, workbook sheet `#00016`, source rows 9–19. It fetches its fixed bundled JSON asset only after the user selects **Load teMatDb sheet #00016 preview**. The loader enforces a small byte limit, SHA-256 pin, fixed record shape, source-row/cell coordinates and source labels. It does not accept a URL or a workbook from the user.

The JSON keeps the exact inspected raw cell strings in three independent series: conductivity from B/C, Seebeck coefficient from F/G, and thermal conductivity (`TC`) from H/I. The worksheet temperature unit is K. The source headers identify the raw conductivity as `10^3 S/cm`, Seebeck as `μV/K`, and TC as `W/m K`. No SI conversion, formula evaluation, interpolation, resistivity inference, PF/ZT calculation or use of the workbook's reported ZT is performed.

Attribution: Byungki Ryu (2025), [teMatDb v1.1.6a](https://github.com/byungkiryu/teMatDb), dataset DOI [10.5281/zenodo.15518036](https://doi.org/10.5281/zenodo.15518036), primary paper DOI [10.1038/am.2016.67](https://doi.org/10.1038/am.2016.67), [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). The selected workbook is `_tematdb_tep_excel_v1.1.6_00001-00050.xlsx`; the displayed source record is sheet `#00016`. The [versioned workbook](https://github.com/byungkiryu/teMatDb/blob/v1.1.6a/data_000_tematdb_raw_excel/_tematdb_tep_excel_v1.1.6_00001-00050.xlsx) is pinned by SHA-256 `3cba497e3b70cee8dd7f6fe16f6e3302ec15899e1f1e24819fd304b3f36c424f` and length 300632 bytes.

The sheet-number/sample-index relationship links this record to the compilation label TP460-3, composition Bi2Te2.2Se0.8, and cited paper. It does not establish a physical specimen join, same-condition measurements, method, direction, carrier type or uncertainty. Resistivity cells are blank. `TC` is not identified as total, lattice or electronic thermal conductivity. The series have separate temperature cells and remain separate in the preview.

The preview has no connection to `NativeThermoelectricAuthority`, thermoelectric derivation, source import, project save, or result APIs. Its identity is dataset-index-only and its thermal basis is unclassified. It cannot establish a Task6 matched pack or scientific admission. Compiler, browser and scientific qualification remain pending.

Selection and JSON formatting were performed for this preview; the selected numeric cell strings are unchanged. No endorsement by the source authors is implied.
