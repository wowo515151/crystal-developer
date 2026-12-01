# Exact coarse upper bound for an omitted thermal tail

This seven-file numerical foundation bounds only the omitted front-vacuum-
hemisphere radiative current density above an energy cutoff. It changes no
existing SLME calculation, spectrum, source authority, adopted data or public
capability. It is not an entire SLME interval, finite-quadrature error certificate,
experimental uncertainty or proof of a material/device's emissivity.

The finite implementation tasks are the analytic proof below, bounded exact
rationals, outward binary64 conversion, independent synthetic references and a
prepared strict hosted checker. There is no general interval library, acquisition
or automatic adoption. Any future integration requires separately reviewed
finite-band/source/absorption/physics and error accounting.

## Analytic proof

Assume the Planck vacuum radiance model, a front emission hemisphere and any
absorptivity function between0and1. The omitted photon-to-current upper is

`Jtail <= 2*pi*q*(k*T)^3/(h^3*c^2) * integral[x0,infinity](x^2/(exp(x)-1)) dx`,

where `x0=Ecut[eV]*q/(k*T)`. This is current density in A/m²; angular integration
uses the projected front hemisphere. It does not add a rear surface, refractive
index multiplier or another emission geometry.

For x>=x0>0,

`1/(exp(x)-1) = exp(-x)/(1-exp(-x)) <= exp(-x)/(1-exp(-x0))`.

Integrating the nonnegative exponential-polynomial gives

`integral <= (x0^2+2*x0+2)/(exp(x0)-1)`.

The elementary bounds exp(x)-1>=x and e>2 imply a positive denominator lower
bound D: use x0 when floor(x0)=0, otherwise `2^floor(x0)-1`. Finally pi<4 follows
from the unit circle lying strictly inside its circumscribed area-four square.
Thus the exact rational

`B = 8*q*(k*T)^3/(h^3*c^2) * (x0^2+2*x0+2)/D`

is a valid coarse upper. No floating exp/log/pi estimate establishes this proof.
The power-of-two approximation is deliberately loose; its piecewise bound need
not be monotone or tight although the true omitted tail decreases with cutoff.

Exact SI values are q=1.602176634e-19 C, k=1.380649e-23 J/K,
h=6.62607015e-34 J·s and c=299792458 m/s. They are defined decimal rationals,
verified against [BIPM SI definitions](https://www.bipm.org/en/measurement-units/)
and [NIST SP330 section2](https://www.nist.gov/pml/special-publication-330/sp-330-section-2).
The model relation is the same front-hemisphere Planck photon-current relation
documented for the existing finite-band implementation; this new foundation
does not certify that implementation's other numerical steps.

## Exact input and output arithmetic

The supported inputs are finite binary64 temperature100..1000 K and cutoff
0.01..20 eV, inclusive. Their actual supplied bit patterns are treated as exact
rationals, rather than silently reinterpreting their displayed decimal spelling.
The SI constants are never replaced with binary64 approximations. GCD-reduced
BigInt rationals implement every step. The domain gives x0<2500 by exact
comparison; exponentiation therefore needs fewer than2500 binary power bits.

The reported work counters describe rational construction. Binary64 conversion
separately enforces the same 8192-bit intermediate ceiling without adding to that
construction counter.

Reduced numerators/denominators are limited to4096bits, intermediates8192bits,
64 rational operations and1048576 Euclidean iterations. These conservative work
bounds cover the domain; they are not adjustable accuracy budgets. Metadata
includes actual work, exact x0/denominator/B rational strings and the proof profile.

`roundPositiveRationalUp` obtains the least finite binary64 value not below B.
Integer bit lengths and an exact comparison establish its base-two exponent;
an integer ceiling quotient constructs the53-bit significand, including exponent
carry. Subnormals use `ceil(B*2^1074)`. DataView encodes the resulting IEEE754
bits directly. No approximate logarithm, floating multiply or epsilon correction
chooses the rounding direction. Positive underflow returns Number.MIN_VALUE,
never a false zero. Values above maximum finite binary64 reject; this cannot
occur for the stated thermal-input domain. The rounding helper accepts only
bounded positive rationals and is not a general interval-arithmetic interface.

The upper number bounds the mathematical Planck-tail model under the stated
assumptions. Exact arithmetic does not turn those model assumptions or supplied
temperatures/cutoffs into experimentally established facts. No favorable score,
efficiency, confidence interval or source permission follows from the bound.

## Independent finite checks

The first-party Python generator uses Fraction and float/nextafter for an
independent upward-rounding oracle. It also computes90-digit Decimal blackbody
tails using the integrated exponential series, with a remaining-series estimate.
These high-precision numerical cross-checks are not the basis of the exact proof.
The fixed grid covers temperature/cutoff endpoints, interior cases, extreme
positive underflow and neighbors of x0=1. An exact dyadic hand case has
T=8010883170/16777216 K and Ecut=1380649/33554432 eV, hence x0=1,D=1 and
`B=40*q*(k*T)^3/(h^3*c^2)`.

Thirteen meaningful TypeScript groups compare exact ratios, native upward bits,
predecessor minimality, true-tail estimates, both denominator branches, normal/
subnormal ties/carry/underflow, maximum finite and domain/resource/security/scope
boundaries. Local checks use builtins and first-party code only. Regenerate only
these synthetic fixtures with `python -I -B tests/solar/thermal-tail-oracles.py`;
verify their bytes with the same command followed by `--check`.

The prepared manual/default-branch hosted workflow uses existing pinned actions,
Node/dependencies with lifecycle hooks disabled and the existing reviewed exact
Python-image guard. It runs strict TypeScript and the independent oracle check,
then uploads safe metadata only. No hosted result, browser result, acquisition,
source adoption or public SLME activation is claimed by this source preparation.
