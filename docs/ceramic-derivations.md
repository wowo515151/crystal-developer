# Native ceramic algebra preparation

This foundation provides two bounded calculations and synthetic tests:
isotropic E, Poisson ratio and E/rho from supplied K/G/density, and equilibrium
density from supplied per-atom mass/volume. No acquisition, real benchmark,
model fitting/admission or public SDK method is added. Declared values and context
are unverified inputs, not experimental observations or authority.

The relations were checked on 1 December 2026 against the official
[Itasca isotropic elastic model](https://docs.itascasoftware.com/itasca900/common/models/elastic/doc/modelelastic.html):
`E=9KG/(3K+G)` and `nu=(3K-2G)/(2(3K+G))`. E/rho retains unit Pa*m3/kg.
The [NIST atomman tutorial](https://www.ctcms.nist.gov/potentials/atomman/tutorial/3.1._ElasticConstants_class.html)
distinguishes Voigt, Reuss and Hill estimates. These definitions remain distinct;
Voigt-only K/G cannot manufacture a Hill/VRH pair. Applying the isotropic relation
to explicitly declared Voigt or Reuss estimates yields a labelled surrogate,
not a measured isotropic modulus or directional single-crystal response.

Density is `mass_per_atom/(equilibrium_volume_per_atom*1e-30)`, evaluated as
`(mass/volume)*1e30`. [NIST SP811 Appendix B.8](https://www.nist.gov/pml/special-publication-811/nist-guide-si-appendix-b-conversion-factors/nist-guide-si-appendix-b8)
gives 1 angstrom=1e-10 m. A volume must be explicitly per atom and declared
equilibrium. An unrelaxed volume stays unknown; a total cell volume has invalid
units. No atom count, structural relaxation, isotope/atomic mass table or porosity
correction is inferred. The density result is not automatically substituted into
the elastic request; source/context assembly remains an explicit later task.

## Closed declarations and unknowns

Inputs are ordinary bounded JSON with schemaVersion 1. Elastic roles are optional
bulk/shear/density; density roles are optional massPerAtom/equilibriumVolume.
Each supplied term has an ID/version, known or explicitly unknown value, exact
canonical unit, declared provenance and optional context/uncertainty. Unknown
values require null and reasons; a missing term cannot become zero. Pa, kg/m3,
kg/atom and angstrom^3/atom are accepted without silent prefix conversion.

Contexts declare subject kind/ID, method ID/version, thermodynamic treatment,
form and averaging. Missing or partial context remains unknown. Static context
has no temperature field; temperature-dependent context requires an exact
positive K value. No 0 K is filled in. K/G contexts match exactly, including
averaging; no tolerance or provenance label substitutes for equality. For E/rho,
density must match subject, method/version, thermodynamic treatment and form.
Its averaging must match K/G or explicitly be `not-applicable`, which is neutral
only for this density comparison. Null, missing or unknown averaging is not a
wildcard. Original density context/input hashes remain unchanged; E/rho retains
the matched elastic context. The separate mass/volume density calculation still
requires full context agreement.

Context mismatch leaves the affected result unknown. An unrelated density does
not erase valid E/nu, but cannot qualify E/rho. Unknown source truth remains unknown
even when a conditional numerical result is computable. No source declaration,
hash or schema pass establishes material identity, physical applicability,
mechanical stability, a complete elastic tensor, strength, lifetime, product
geometry/form or manufacturing economics.

Declared input bounds are validated and retained, not propagated as independent
experimental errors. Correlations and model uncertainty are not supplied.
Numerical error bounds and experimental uncertainty remain null; all scientific,
experimental, product, strength, porosity-correction and cost qualifications remain
false. No favorable interval or confidence percentage is invented.

## Numerical and integrity boundaries

K/G are scaled before multiplication, avoiding overflow of an unnecessary K*G.
Positive moduli permit valid negative Poisson ratios. A rounded endpoint at -1
or 0.5 fails closed as a precision limit rather than being clamped. Tiny positive
derived E/rho values are retained; input floors are not copied onto other units.

Operational binary64 ranges are intentionally broad: moduli 1e-100–1e200 Pa,
density 1e-100–1e150 kg/m3, per-atom mass 1e-40–1e-20 kg and per-atom volume 1e-12–1e12
angstrom^3. Derived values are positive finite and at most 1e305, except Poisson's
signed dimensionless value. Exact-temperature input is 1e-6–1e5 K. These are
representation/work limits, not validated physical applicability domains or claims
that extreme inputs describe real atoms or ceramics.

First-party inspectJson runs before any capture, rejecting accessors, cycles,
unsafe keys, classes, malformed JSON values and oversized content. Inputs are
copied/frozen before asynchronous hashing. The result retains the exact input and
provenance, raw quantity hashes, effective declared-context hashes, input hash and
output hash. Canonical preimages are checked in tests; substantive context or
provenance differences remain bound. A native owner supplies the hash function;
hashes are integrity metadata, not model/source authorization.

## Verification scope

Reference JSON contains only synthetic hand fractions and 70-digit Decimal
oracles. Its unscaled high-precision relations are independent of the native
scaled implementation. Cases include ordinary, auxetic and zero-Poisson examples,
large K/G where direct multiplication overflows, very small derived stiffness,
and per-atom volume conversion extremes. These are arithmetic checks, not real
material benchmarks or certified floating-error estimates.

Tests also cover exact/static context, missing terms, all context mismatches,
Voigt/Reuss/Hill preservation, unrelaxed/total-cell refusal, units/numeric bounds,
unrelated uncertainty, inert input guards, hash preimages, immutable snapshots and
asynchronous mutation. Pure local checks need only Node builtins and first-party
TypeScript via Node's type stripping; no external arithmetic package executes.

`scripts/check-ceramics.mjs` is a prepared hosted-only strict TypeScript plus
synthetic-test checker. It uses the existing host/extension guards before loading
the already reviewed TypeScript dependency, retains only safe metadata and hashes,
and installs/acquires nothing. The manual `ceramic-derivations.yml` workflow uses
the existing reviewed hosted dependencies and retains metadata only; actual
hosted success is not claimed before its evidence is collected.
Actual source-pinned benchmarks, trained K/G/equilibrium-volume models, full native
integration and mandatory R2 scientific acceptance remain separate.
