# Native spectral data foundation

This is bounded preparation for CD-056. It does not establish CD-056 acceptance, enable public R2 methods, admit measured spectra, or implement PV/detector performance. The native modules need no new dependencies. The manual workflow performs strict hosted TypeScript checking; its report contains only identities, hashes, fixed checks and limits. Local execution is restricted to these first-party numeric fixtures and Python standard-library reference arithmetic.

`normalizeSpectrum(unknown)` validates data-only schema version 1, clones and deeply freezes the source snapshot, sorts ascending and retains every original sample index. `sampleSpectrum` and `sampleSpectrumView` accept that issued native object. Serialized copies are data requiring validation again. This native issuance protects interpolation bookkeeping; it does not establish source accuracy, provenance approval or scientific eligibility.

Axes are photon energy `eV` and **vacuum** wavelength `nm`. Positive finite wavelengths span 0.001 to 10,000,000 nm, with reciprocal energy limits. Units are explicit: `W/(m2*nm)` or `W/(m2*eV)` for irradiance; `photons/(s*m2*nm)` or `photons/(s*m2*eV)` for photon flux; `1/m` for absorption (source `1/cm` converts by 100); `1` for external no-gain EQE. Absorption and EQE are pointwise functions, not spectral densities. EQE values above 1, gain conventions, air wavelengths and other units are unsupported in this profile.

Every source declares orientation, temperature applicability, collection applicability, sub-gap policy, source ID/version/hash and source origin. Explicit null context causes abstention. An orientation string and declared hash are recorded source claims, not native verification of tensor orientation or source truth. Radiation requires collection and sub-gap policies to be explicitly not applicable; optical functions require a temperature and an as-sampled/no-extension sub-gap policy. EQE requires external no-gain collection. No absorption-to-EQE shortcut, optical collection assumption or unobserved sub-gap extension exists.

## Equations and primary verification

The SI defining values are exact: `h = 6.62607015e-34 J s`, `c = 299792458 m/s`, and `1 eV = 1.602176634e-19 J`. Arithmetic here approximates them in binary64. NIST and BIPM define these constants; IUPAC defines spectral photon irradiance as a derivative with respect to wavelength and gives photon energy `hc/lambda`. References were checked on 2026-12-01. [NIST SP330, section 2](https://www.nist.gov/pml/special-publication-330/sp-330-section-2), [BIPM defining constants](https://www.bipm.org/en/measurement-units/si-defining-constants), [IUPAC spectral photon irradiance](https://goldbook.iupac.org/terms/view/14094), [IUPAC analytical compendium, photon quantities](https://publications.iupac.org/analytical_compendium/Cha10sec323.pdf).

Let `H = h*c*1e9` in J nm and `K = H/q` in eV nm. Then `E = K/lambda`, photon energy is `H/lambda` J or `q*E` J, and conservation of the differential quantity gives `f_target = f_source * abs(dx_source/dx_target)`. Thus the wavelength-to-energy density Jacobian is `lambda^2/K` nm/eV, and the reverse Jacobian is `E^2/K` eV/nm. The absolute derivative reverses axis order without making a density negative. Absorption and EQE receive no density Jacobian.

This change of variables is derived from those definitions; no emission line-shape approximation is used. A display view on a transformed axis retains the **original interpolation basis**. Replacing it with trapezoids between transformed knots would change the physical function and can change area. An independent fixture demonstrates that error rather than accepting it.

`integrateRadiation` integrates only the declared source-basis piecewise-linear segments. Same-kind integrals use trapezoids in that basis. Photon/energy conversions additionally use closed-form moments `integral(x*y(x))` or `integral(y(x)/x)`, with the photon energy factors above. For a segment `u..v`, the first moment is `(v-u)/6 * ((2u+v)*yu + (u+2v)*yv)`. For the reciprocal moment set `r=(v-u)/u`, `L=log1p(r)`, and `phi=1-L/r`; the result is `yu*(L-phi)+yv*phi`. Small `r` uses `phi=r/2-r^2/3+...-r^8/9` to avoid cancellation. The logarithm series is verified against [NIST DLMF 4.6.1](https://dlmf.nist.gov/4.6.E1). These are integrals of the declared interpolation, not an assertion of experimental quadrature accuracy.

## Coverage and numerical behavior

Interpolation is either unavailable or linear with an explicit maximum gap in the **source axis unit**. Null ordinates remain unknown. No extrapolation, bridging missing samples, implicit zero fill or inferred wavelength range is allowed. Descending and mixed input axes sort with retained indices; duplicate or reciprocal-colliding coordinates reject. Exact transformed source knots are recognized without an epsilon coverage window. Requested-axis support checks and complements retain even a one-ULP outside band after reciprocal rounding.

An adjacent query can invert to the same binary64 source coordinate as a knot
without matching its transformed coordinate. Such a query is unknown with
`AXIS_RESOLUTION`. An interior integration endpoint with this alias rejects
with `NUMERIC_RANGE`. Outside-support endpoints still contribute missing
coverage. This is a representational limit, not a physical resolution or
measurement uncertainty estimate.

Each integral contains requested, covered and missing intervals, an explicitly named **axis span** fraction, source/context, interpolation basis and method ID. `require-full` returns unknown/null when any requested interval is missing. `intersection` may return a partial value applying **only to its covered intervals**. No overlap returns unknown/null. A genuinely declared all-zero covered curve returns zero. Coverage fraction is coordinate dependent and is never labeled power fraction or uncertainty.

Input limits are 1 MiB JSON, 4096 samples/queries, depth 20 and 50,000 nodes. Nonzero source ordinates must be at least `1e-200`, at most `1e100`; finite nonnegative calculations are bounded by `1e150`. Invalid/overflow/unsupported resolution or underflow to zero rejects rather than silently clipping. Integration processes at most 4095 source segments. Work is bounded synchronous native arithmetic; moving future large computations to a Worker is separate work. There is no certified global numerical error bound; both numerical and sampling error bounds remain null. Fraction-only clamping covers at most `1e-14` floating summation roundoff and never changes the missing-interval completeness decision.

## Verification and remaining work

The finite corpus has 40 named groups: 10 conversion/normalization, 11 analytic integration, and 19 context/coverage/resource/adversarial groups. Python stdlib `Decimal` at 90 digits independently generates checked-in analytic oracle values directly from decimal SI definitions and antiderivatives. It does not import the TypeScript implementation. Tiny-interval expected values use the exact binary64 endpoint values via `Decimal.from_float`. These are synthetic analytic fixtures; none are literature measurements. Normal comparison tolerance is relative `2e-12`, including SI binary64 and logarithmic arithmetic; it is a software fixture tolerance, not physical uncertainty.

The hosted manual probe checks strict ES2022 semantics without DOM/Node ambient authority for the modules, then executes all 40 groups. It retains `spectral-contract-evidence/report.json` only. The source-code workflow does not acquire spectra or upload executable/generated artifacts. The checked-in oracle can be regenerated locally with the first-party `tests/spectra/oracles.py` using only Python builtins.

Spectrum/optical source admission, redistribution review, measured uncertainty, anisotropic response, solar-spectrum pack publication, alpha/EQE coupling, finite-temperature/device assumptions, detector charge collection, validated derived models, offline/browser equivalence and task acceptance remain separate reviewed work. These primitives alone cannot determine photovoltaic efficiency, SLME, detector quantum efficiency or collection performance.

Hosted run **46634759632**, source `1127fe49c3ab47aac4b80c4b3ab3d5837805ae6e`, passed strict checking and all **40** groups. The [verified receipt](verification/spectral-foundation-20261201.json) binds all twelve source hashes and retains the two earlier fixture type failures. This is software foundation evidence; task and real benchmark acceptance remain pending.
