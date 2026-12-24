# Periodic transport method decision

Task 1 remains blocked at independent reference and implementation qualification. The proposed observable is the n-type Seebeck coefficient in the source table's `zz` column for bulk Bi₂Te₃ (JVASP-25, trigonal R-3m, optB88-vdW), at 600 K and a reported doping magnitude of 10²⁰ cm⁻³. The [retained NIST JARVIS observation](../packages/data/src/documentary-evidence/nist-jv25-transport-observation-v2.json) records −164.16 µV/K. It is a computed source-table observation, not a measurement, an application prediction or an independent validation target. The source-table column has no verified mapping to a Miller direction, specimen axis or tensor basis. Physical specimen, source release and uncertainty remain unknown.

The [JARVIS method inventory](https://jarvis-materials-design.github.io/dbdocs/jarvisdft/) distinguishes BoltzTraP transport from structural and optical calculations. The retained observation records CRTA with τ = 10⁻¹⁴ s in nearby ZT discussion only. It does not establish that value for this Seebeck row. Do not infer τ cancellation, a physical direction, interpolation, conductivity, power factor or ZT from the row.

## Reference screen, 24 December 2026

At 600 K and the reported n-type doping of 10²⁰ cm⁻³, the
[JVASP-25 table](https://www.ctcms.nist.gov/~knc6/jsmol/JVASP-25.html)
lists −214.14, −164.16 and −164.16 µV/K in xx, yy and zz order.
The unequal diagonal entries matter. An axis swap between xx and zz
would change the comparison by 49.98 µV/K. The table labels alone cannot
assign either value to a laboratory direction. Retain the existing zz
observation and keep the independent comparison open.

### JVASP-25 tensor-axis check

The official record identifies JVASP-25 as trigonal (R\bar{3}m).
It gives a rhombohedral primitive cell with equal 10.713 Å edges and
23.977° angles, and a conventional hexagonal cell with a = b = 4.451 Å,
c = 31.202 Å and γ = 120°. The page describes its 300 K directional
plots as tensor eigenvalues, then labels the 600 K, 10²⁰ cm⁻³ table
columns xx, yy and zz. The three entries are −214.14, −164.16 and
−164.16 µV/K. The two equal entries are consistent with the pair of
equivalent directions expected for a uniaxial rank-2 transport tensor.
They do not identify which pair or the unique eigenvector with the
conventional cell's basal plane and c axis. The page gives no table
coordinate frame, tensor eigenvectors or transform from its calculation
axes to the displayed conventional cell. The 300 K eigenvalue description
does not supply that missing transform for this 600 K row.

To map the columns, obtain the full 600 K Seebeck tensor, its basis
vectors and cell setting from the same calculation, then verify its
rotation under the (R\bar{3}m) symmetry and transform it to the
conventional hexagonal frame. If the published result contains only
eigenvalues, eigenvectors or an explicit crystallographic direction
assignment are still required. Until then, xx is only the unique listed
value and yy/zz are equal listed values. None can be called the c-axis,
basal-plane, Miller-direction or specimen-axis result.
[Official JVASP-25 cell and transport record](https://www.ctcms.nist.gov/~knc6/jsmol/JVASP-25.html)

Hinsche et al. distinguish in-plane and cross-plane transport and include
bulk endpoints in a Bi₂Te₃/Sb₂Te₃ study. Figure 3(b) gives the magnitude
of the in-plane n-type thermopower at room temperature for 3, 6 and
9 × 10¹⁹ cm⁻³. Its direction, temperature and concentration all differ
from the target. The superlattice results describe different structures.
[Hinsche et al., Fig. 3 and discussion](https://arxiv.org/pdf/1206.4078#page=5)

### Independent Bi₂Te₃ measurement check

Recatala-Gomez et al. measured electrodeposited Bi₂Te₃ thin films.
Their temperature-dependent Seebeck measurement is in-plane. A room-
temperature Hall measurement was possible on only one exfoliated specimen
(Sample 2); the authors report a carrier concentration of 8.7 × 10²⁰ cm⁻³
and associate it with Seebeck coefficient −11.8 µV/K. The Hall result is
for the exfoliated film, not a bulk single crystal. The paper notes that
removing and transferring the film may alter its structure or electronic
properties. The Seebeck series is a film measurement and does not provide
a 600 K bulk value. No transformation from its in-plane measurement to
the JARVIS zz column is justified.
[Recatala-Gomez et al. (2020), results and methods](https://pmc.ncbi.nlm.nih.gov/articles/PMC7578806/)

This is a useful same-order-of-magnitude carrier-density context point,
not a matched independent reference. The reported Hall concentration is
at room temperature. The available report does not establish a matching
600 K Hall concentration or map the JARVIS tensor column to the film's
laboratory measurement direction. The computed bulk observation at
10²⁰ cm⁻³ and 600 K therefore remains unvalidated.

### Next retained candidate

For Si, [JVASP-1002](https://www.ctcms.nist.gov/~knc6/jsmol/JVASP-1002.html)
reports Fd-3m (227), an optB88-vdW primitive cell with 60° angles and
3.885 Å edges to displayed precision. The retained two-site cell is a
candidate for a direct comparison. The same source's n-type row gives
−224.03 µV/K for xx, yy and zz at 600 K and 10²⁰ cm⁻³. Equal displayed
values remove the diagonal choice for this one reproduction check.
They supply no evidence about general tensor orientation, missing
off-diagonal terms or independent accuracy. Keep the one-site Si cell
JVASP-7577 separate.

### Independent Si measurement check

The primary 2015 study by Ohishi et al. confirms measurements on heavily
doped n- and p-type single-crystal Si from room temperature to above
1000 K, with concentrations stated as 10¹⁸–10²⁰ cm⁻³. Its accessible
abstract does not expose the individual n-type sample concentration,
value at 600 K, axis, uncertainty, or whether the concentration on the
reported curve is nominal doping or measured mobile carriers. Those
missing fields prevent treating the paper as a matched observation for
JVASP-1002's n-type, 10²⁰ cm⁻³, 600 K result.
[Ohishi et al. (2015)](https://doi.org/10.7567/JJAP.54.071301)

As a separate experimental context point, a 2023 study measured four
phosphorus-doped n-type [111]-oriented Si single crystals at 300 K. Its
table reports carrier densities through 7.0 × 10¹⁸ cm⁻³. The reported
total Seebeck coefficient changes from −1252 to −679 µV/K as carrier
density increases from 1.6 × 10¹⁷ to 7.0 × 10¹⁸ cm⁻³. The authors state
±2% accuracy for their Seebeck measurement system. This is a useful check
on sign, scale and measurement practice, while its temperature and carrier
density do not reach the JARVIS target. The paper discusses oriented
crystals and measures through the sample thickness, but the available
description does not provide a direction-matched value at the target.
Do not extrapolate it to 600 K or 10²⁰ cm⁻³.
[Hase et al. (2023), Methods, Table 1 and Fig. 4](https://doi.org/10.1038/s41598-023-40685-6)

The experiment's stated ±2% instrument accuracy is not a sample-specific
uncertainty for the 2015 reference or for JARVIS. Neither source evidence
reviewed here supplies a fully matched independent 600 K, n-type,
10²⁰ cm⁻³ silicon datum with documented sample direction and uncertainty.
The Si comparison remains a candidate screen, not validation.

For a future bounded benchmark, require an independently justified reference for the same material, carrier, temperature, doping and documented tensor basis, with the scattering treatment and units explicit. A comparison against the same source row would test reproduction only. Abstain when the basis, scattering applicability or independent reference cannot be matched. No tolerance or uncertainty is assigned without reference evidence.

BoltzTraP is a candidate family named by the retained [method review](model-data-review.md). No exact version, reviewed license/runtime dependency closure, browser-compatible execution path or resource budget has been admitted for this benchmark. The bounded hosted-benchmark decision is to defer execution until those items and the independent reference are reviewed. No solver acquisition, custom implementation, hosted run or scientific validation is claimed.
