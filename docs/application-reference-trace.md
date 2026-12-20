# Application claim and reference trace

This trace connects declared screening claims to their existing checks. A passed
software check establishes the stated fixture behavior, not the truth of a
material property or a device result. The original CD-067 and HolisticSpec
acceptance scope remains open.

| Claim and unit | Bound context and criterion | Observed evidence and limits |
| --- | --- | --- |
| Thermal screen, total conductivity W/(m K), electrical conductivity S/m, nominal resistance K/W | Fixed fictitious dense polycrystalline pellet, 300 K, specimen z direction; thermal minimum 15 W/(m K), electrical maximum 2e-8 S/m. Uniform 0.02 m thickness and 0.02 m² area. Nominal or explicitly required bounds policy. | Reference gates pass for declared 20 W/(m K) and 1e-8 S/m; nominal L/(kA) is 0.05 K/W, checked within absolute 1e-14. Strength stays unknown; wrong form, wrong property or missing thermal evidence withholds resistance. Missing bounds leave gates unknown even when nominal resistance is available. No propagated uncertainty, contact resistance or device qualification. |
| Referenced SLME, current density A/m², power W/m² and efficiency fraction | Synthetic flat illumination and absorption, 1 eV fundamental/direct gaps, 300 K, 5e-7 m thickness, explicit ideal double-pass and finite thermal upper 3 eV. Full source power remains the denominator. Numerical refinement defaults to 1e-8. Hosted relative tolerances are 2e-7 for analytical Jsc and Decimal J0, and 1e-12 for power/full-denominator normalization. | The complete hosted handoff checks those three quantities. It produces calculated reference screening. Missing coverage and context mismatch remain unknown. The fixture is not measured illumination or a qualified device; finite quadrature and the conditional tail range are not overall certified errors or physical uncertainty. |
| Ceramic equilibrium density kg/m³, isotropic E Pa, Poisson ratio dimensionless, E/rho Pa m³/kg | Fixed fictitious phase and dense pellet, exact source, form and static treatment. Explicit equilibrium per-atom volume 10 Å³/atom and mass 5e-26 kg/atom; declared K = 100 GPa and G = 60 GPa. Relative hand-reference tolerance 1e-12. | Density 5000 kg/m³, E 150 GPa, nu 0.25 and E/rho 30e6 Pa m³/kg match the hand reference. Unrelaxed volume withholds density and specific stiffness while conditional E remains available. Shear context mismatch withholds E; phase mismatch rejects and invalid modulus unit fails the elastic node. No strength, porosity, directional tensor or manufacturing qualification. |
| ZT dimensionless | Fictitious solid pellet with matched phase/specimen, scalar transport and 500 K. Seebeck 200 µV/K, electrical conductivity 100000 S/m, total open-circuit thermal conductivity 2 W/(m K). Nominal hand-reference absolute tolerance 1e-12. | ZT = 1 for the declared inputs. Thermal boundary, phase and temperature mismatches remain unknown. Derived uncertainty stays unknown. Source-local curve tokens and measured records cannot authorize this fixture path. No measured transport or device claim follows. |

## Reference and method bindings

### Thermal

The [native handoff](../packages/chains/src/chain-thermal-screen.ts) binds the
code-owned source, phase, specimen, form and conditions to
[declared-thermal-substrate-screen-v1](../packages/applications/src/thermal-substrate.ts).
The [native tests](../tests/chain-thermal-screen-native.test.mjs) use an independent
hand evaluation of L/(kA) for the nominal reference and check the negative cases.
The [hosted run](https://github.com/wowo515151/crystal-developer/actions/runs/50571346094)
used source `6ec93fc22d6f5ea94ca2e3ea9b69394375c8704d`.
The threshold values are fixture choices, with no experimental basis supplied.

### Photovoltaics

The [native handoff](../packages/chains/src/chain-slme.ts) calls the
[referenced screening method](../packages/solar/src/referenced-slme.ts) using
source-bound synthetic illumination and absorption. The
[native hosted run](https://github.com/wowo515151/crystal-developer/actions/runs/50570615542)
used source `d79dcc31dd41e316a76176964fbea84d45b779ed`. Its
[verifier](../scripts/verify-hosted-chain-slme.mjs) applies the hosted
relative tolerances in the table. The [reference tests](../tests/solar/referenced-slme.test.ts),
[Decimal oracle](../tests/solar/oracles.json) and
[method notes](solar-referenced-slme.md) distinguish analytical numerical
references from measured validation. The source-level test declares a relative
2e-7 comparison and an independent Newton maximum-power check. The oracle's
per-eV cases and the wavelength test are separate from the hosted handoff; the
linked native run does not establish the Newton check.

The [PV comparison](../packages/applications/src/photovoltaic-comparison.ts)
requires supported predictions with matching model, target, method, calibration
and conditions before reporting nominal pairwise differences. It withholds
cost per screening watt without the exact matching power denominator. It offers
no achieved-device efficiency or independent physical validation. The
[finite ranking contract](ranking.md) separately requires exact no-worse on
all objectives and improvement exceeding the declared absolute/relative
tolerance on at least one; it does not turn a screening difference into a
validated material ranking.

### Ceramics

The [native handoff](../packages/chains/src/chain-ceramic.ts) binds the density
artifact as the elastic parent. The [service](../packages/ceramics/src/elastic.ts)
uses the declared equilibrium volume and isotropic K/G relations. The
[method notes](ceramic-derivations.md) cite the Itasca relation, NIST unit
conversion and NIST averaging definitions. Those sources support equations and
units, not the fictitious specimen's properties. The
[native tests](../tests/chain-ceramic-native.test.mjs) check the hand reference
and withheld cases. The [hosted run](https://github.com/wowo515151/crystal-developer/actions/runs/50566014147)
used source `d6475b3e9a95c8bbc21de23842d71630f56c14a3`.
Experimental uncertainty and numerical error bounds remain unavailable.

### Thermoelectrics

The [native handoff](../packages/chains/src/chain-zt.ts) uses
[derive:zt-total-open-circuit 1.0.0](../packages/core/src/derive.ts) with exact
specimen, phase, temperature, form and transport context. The
[native tests](../tests/chain-zt-native.test.mjs) check the nominal scalar
S² sigma T/kappa hand reference and the withheld cases. The
[hosted run](https://github.com/wowo515151/crystal-developer/actions/runs/50559700667)
used source `b54cb7256463c7b2dca85efa75f7d98d445c2fd2`.
The [source-local observations](thermoelectric-data.md) lack a matched complete
transport context and do not supply an independent measured ZT reference.

## Remaining evidence

The fixed checks provide arithmetic, identity and refusal evidence. They do not
establish independently measured material properties, calibrated predictions,
qualified product geometry, actual manufacturing costs or achieved performance.
An applicable independent reference must bind the actual domain, material,
specimen/form, conditions, method and uncertainty before a scientific or product
claim can be assessed. The [thermal guide](chain-thermal-screen.md),
[SLME guide](chain-synthetic-slme.md), [ceramic guide](chain-ceramic-handoff.md)
and [ZT guide](chain-zt-handoff.md) retain the individual scope and failure
histories. All scientific admission flags remain false for these fixtures.
