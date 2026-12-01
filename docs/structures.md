# Structural identity and geometry

CD-025 provides independent structural-core functions in `structures.ts`. The
completion gate is strict semantic checking plus the finite fixture corpus in
`check-structures.mjs`, after CD-024 is accepted. No index, SDK registry or public
serialized contract is changed by this module.

`validatePhase`, `validateSpecimen` and `validateStructure` use injected generated
DTO validators after bounded, getter-free JSON inspection. Outputs are copied and
deeply frozen; caller objects are not frozen or modified. Structure inspection
returns the record, cell volume, ordered status and diagnostics. A complete
`validateIdentityRecords` graph also checks supplied composition IDs, unique
cross-kind record IDs and consistent phase/structure/specimen references. It
never merges phase IDs by formula label or geometric similarity. Specimen form,
conditions and processing-history references remain separate and unchanged.

Lattice rows are Cartesian vectors `a,b,c` in angstrom. The separately named
conversion functions use fractional `f` and Cartesian `r` respectively:

```
r = f0*a + f1*b + f2*c
V = a . (b x c)
f = [r . (b x c), r . (c x a), r . (a x b)] / V
```

These equations were verified against [IUCr International Tables C,
1.1.1.1–2](https://it.iucr.org/Cb/ch1o1v0001/sec1o1o1/). The diagonal basis change
was checked against [ORNL's direct/fractional basis-change
relations](https://single-crystal.ornl.gov/more/basis/index.html), transposing its
column-basis convention to the project's stored rows. The [Gemmi Python unit-cell
example](https://gemmi.readthedocs.io/en/stable/cell.html) supplies independent
orthogonal expected volume 44720.2568 and half-coordinate
`[12.56,19.75,22.535]` for lengths `[25.12,39.50,45.07]`. No Gemmi/library source
was downloaded or executed. An independent hand fixture, crosschecked by the
parent with standard-library rational arithmetic, has skew rows
`[2,0,0];[1,3,0];[0.5,0.25,4]`, volume24 and explicitly recorded image coordinates.

The fixed numeric profile rejects left-handed, singular and poorly conditioned
cells rather than silently normalizing them. Row lengths are 1e-6 through1e6
angstrom, volume is at least1e-12 angstrom cubed, and positive volume divided by
the product of row lengths is at least1e-10. Fractional magnitudes are at most1e6
and Cartesian magnitudes at most1e9 angstrom. These are explicit implementation
bounds, not physical plausibility or precision guarantees. Coordinates are not
silently wrapped. Tests use absolute1e-10 plus relative1e-12 numeric tolerance.

Each site keeps its stable ID and exact supplied occupancy numbers. Duplicate
site IDs/species, all-zero occupancy and totals above1 plus1e-12 are rejected.
The sum tolerance accommodates floating-point addition only; nothing is
renormalized. Only a single species with occupancy exactly1 is treated as ordered.
Partial/mixed models receive `UNSUPPORTED_DISORDER`; `requireOrderedStructure`
revalidates the actual structure with generated contracts before permitting an
ordered-only consumer. A forged caller `ordered:true` flag cannot bypass it.

`diagonalSupercell(parent, [nx,ny,nz], {id,siteIdPrefix?}, contracts)` supports
positive integer diagonal repeats only: each repeat≤32, copies≤512 and output
sites≤10000. Replication along a nonperiodic axis is unsupported. The method
checks bounds before allocating copies, scales lattice row i by ni and maps each
site/image using `(f+t)/n`. It preserves species, occupancy, periodicity and phase
reference; twelve records may still represent weighted occupancy nine.

Every result has a caller-supplied new structure ID and deterministic unique site
IDs within that structure. A short explicit prefix is needed for structure IDs
longer than140 characters. No global catalog identity authority is implied.
The strict Structure DTO lacks history, so a typed `DerivedStructure` wrapper
records parent/new IDs, repeats, parent symmetry and each site/image translation.
History is retained across transformations, capped at32 steps/50000 total images,
and copied before freezing. The new DTO does not assert the parent's symmetry;
that metadata stays separately in history. Provenance marks heuristic/derived,
schema-validated, generated-unrelaxed geometry and direct parent input IDs. It
preserves parent limitations and phase-match status and makes no new experimental
discovery, relaxation or inherited-property claim.

The wire profile is16MiB/500000 nodes and10000 entries per array; a loaded graph
has at most256 identities and10000 total sites. All math is synchronous native
work; large application jobs must use the scheduler's worker-backed path. The
approved hosted runner writes bounded JSON to `structures-evidence/report.json`.
The fixtures cover orthogonal/skewed/rotated cells, hand image equivalence,
occupancy, polymorph separation, immutable lineage and explicit invalid bounds.
