# Published ideal SQ mathematical benchmark

This source-only benchmark exercises the **unchanged** generic finite-v1 `calculateSLME` and actual `normalizeSpectrum` validators at one ideal mathematical case. It does not use an AM0 authority, a measured material spectrum, G173 data, a new production calculation API or a trained model. Public R2 availability and scientific admission stay unchanged. Hosted strict checking and independent source review remain pending.

## Published conditions and interpretation

The [Shockley and Queisser 1961 paper, DOI10.1063/1.1736034](https://doi.org/10.1063/1.1736034) states an ideal limit about 30% near Eg1.1eV. The reviewed [original section3, page514](https://search.iczhiku.com/paper/EeCw3n1ytY3Jstxy.pdf) uses two emitting faces with total emitting area twice projected area. The [original figure6 reproduced in the MIT course lecture, page30](https://ocw.mit.edu/courses/2-627-fundamentals-of-photovoltaics-fall-2013/0dbf9313c11840f2bece4644380ad0b1_MIT2_627F13_lec14.pdf#page=30) specifies Ts6000K, Tc300K, unit absorption/collection, radiative fraction1, fw2.18e−5 and f1.09e−5. Only these numerical/method facts and our own formulas are retained. No article, scan, figure, caption or source code is copied, acquired or redistributed by this workflow; links do not imply asset redistribution permission.

The normalization is explicit: original projected-area Jsc, J0 and Pin are **all divided by2**. The one-hemisphere kernel then represents densities **per total emitting area**, with the solar Planck source multiplied by fw/2=1.09e−5. Voltage, fill factor and efficiency are unchanged by that uniform transformation. Native currents are not the original projected-area currents. This is not a change from the original two emitting faces to a rear-mirrored device. The generic kernel still names its double-pass optical assumption; at α=10⁹m⁻¹ and L=10⁻⁶m, exp(−2αL)=exp(−2000)≈2.58e−869, so the opaque-limit absorptivity is1 to binary64 precision and the optical pass count is immaterial for this benchmark. The positive opacity residual is retained as a Decimal string rather than silently declared exactly zero.

An intentionally wrong control doubles solar current and incident power **without** doubling dark current. It changes Voc and efficiency. The independent oracle detects it under the fine numerical criterion, even though its roughly30.04% result still looks compatible with the published coarse “about30%” statement. Coarse reference agreement alone therefore cannot validate normalization.

## Frozen numerical conditions and criteria

`solar-pipeline/sq-ideal-policy.json` was written and its raw LF SHA256 `6b9d19f1a4d1c2fde22c22f3d53adb15e2b0d13ae21b05c2dfe63169c2afb91e` recorded **before any benchmark computation**. The sorted compact JSON policy hash is `22350cef36df4437b203e23f92b322bd870bac800280211aa95dfe55b7a26177`; policy physical numbers are decimal strings, not differing Python/JavaScript floating representations. No criterion was chosen from the observed results.

The fixed point has Eg=Eda=1.1eV, Tc300K, Ts6000K, fr1 and the opaque coefficient/thickness above. The first-party theoretical source has eV spectral irradiance

I(E)=f·2π·(qE)³·q / [h³c²(expm1(qE/kTs))],

where the last q is the per-eV Jacobian. SI h,c,q,k are explicit exact constants. Source support is .005..10eV, with 2,000 knots at .005eV spacing or3,999 knots at .0025eV spacing; both stay below the existing4,096-sample cap. Interpolation is linear in eV without extension. The denominator retains the complete finite reference, including below-gap power. Native thermal emission uses .005..6eV with the explicit zero-absorptivity cutoff below1.1eV.

Predeclared criteria are native versus independent ideal relative difference≤1e−4; coarse versus refined relative difference≤1e−4; and compatibility of the single1.1eV point with the stated30% within **one percentage point**. The last is only a coarse stated-reference check, not experimental uncertainty or a high-precision numerical oracle. No gap sweep or global maximum is proved. Conditions, mathematical limits and benchmark compatibility do not establish a real absorber's screening or achieved efficiency.

## Independent oracle

`sq-ideal-oracles.py` uses only the Python standard library with80-digit Decimal context. It does not import or transcribe the native adaptive quadrature/bisection kernel. The Planck tail moments are derived from 1/(eˣ−1)=Σe⁻ⁿˣ:

I2(x)=Σ e⁻ⁿˣ[x²/n+2x/n²+2/n³],

I3(x)=Σ e⁻ⁿˣ[x³/n+3x²/n²+6x/n³+6/n⁴].

The full incident power uses I3(0)=π⁴/15. Finite continuous cases subtract source/thermal tail moments at the stated boundaries. The positive decreasing polynomial coefficients give a geometric remainder estimate from the first omitted term divided by1−e⁻ˣ; each call stops at the frozen1e−72 dimensionless estimate, capped at40,000 terms. The observed maximum is15,191 terms. These held-Decimal remainder estimates do not certify all arithmetic/physical error.

The oracle also integrates the **actual declared linear eV source** independently: in a bin I(E)=a+bE, the current contribution is a·ln(Ehi/Elo)+b(Ehi−Elo), since q cancels from qI/(qE). Incident power uses the exact linear-bin trapezoid. Dark current uses the independent finite Planck moment. A Newton root of x+ln(1+x)=ln(1+Jsc/J0) supplies maximum power, separately from the native bisection. Original projected densities, uniformly normalized densities and the wrong solar-only normalization are calculated independently. Uniform-area invariance is checked at the separately frozen1e−70 Decimal relative criterion; last-place80-digit text is not required to be identical.

## Initial observations and limitations

The native coarse result is **29.35232631285604%**, refined **29.352352605078985%**, versus independent infinite ideal **29.352244763548454%**. Coarse/ideal relative difference is about2.78e−6, refined/ideal3.67e−6 and coarse/refined8.96e−7. All meet the fixed criteria. Refinement approaches the finite continuous problem, so it need not monotonically reduce distance to the different infinite-band ideal: the coarse interpolation error partly cancels finite-band effects. The full continuous finite ideal is about29.3523613692%.

Separate oracle estimates retain solar power omitted below .005eV (about3.70e−5W/m²) and above10eV (about.00417W/m²), their combined incident fraction about5.25e−6, above-source-band current fraction about1.23e−6, and positive thermal current omitted above6eV (about2.38e−93A/m², relative1.38e−81). Below-gap thermal absorptivity is zero by the declared step model. Opacity residual is below binary64 representability but remains positive in the reference strings. No tails are filled with invented zero data, no full native infinite-band equivalence is asserted, and these estimates are not added into a certified overall efficiency interval. Experimental uncertainty is null.

The source-only candidate has12 focused native benchmark groups and the unchanged21 finite-v1 regression groups (33), plus independent Decimal regeneration/checking. Local first-party execution passes all33 groups and the oracle check. Hosted strict semantics and its complete source-bound receipt remain required. The workflow acquires no scientific assets or third-party algorithm and uploads only fixed metadata, theoretical numbers, codes, positions, counts and hashes. It does not satisfy unrelated CD-056/CD-057 prerequisites, prove a material model, or grant scientific/public admission.
