# Process and product metadata

CD-028 separates `NativeProductSpec`, `ProcessProductState`, `NativeProcessStep`
and `NativeRecipe` from balanced reaction records. These are native internal
types; public schema/SDK activation is a later integration task. The module
provides metadata validation and compatibility checks, not executable synthesis
instructions, a safety assessment or a claim of physical manufacturability.

Product specifications identify composition, exact or composition-only phase
match policy, form, grade, dimensional intervals, minimum purity, accepted
quantity and property conditions. Exact phase policy requires a phase ID.
Specimen states retain separate species, phase/composition, form/grade, assay,
dimension and evidence fields. Formula strings and operation names do not stand
in for identities or quality requirements.

Recipe steps explicitly link existing input states to new output states in
dependency order. Preparation, mixing, conversion, thermal treatment, isolation,
purification, growth, densification, cutting, polishing and quality assessment
remain distinct operations. Chemical conversion requires a reaction link;
composition changes cannot hide behind a growth or thermal-treatment label.
New single-crystal form needs an explicit growth transition with compatible
evidence; an assumed growth model remains unknown. A powder-only record fails
a single-crystal requirement. Output state reuse/recycling is explicitly
unsupported in the R1 acyclic profile, rather than expanded indefinitely.

`validateProductSpec`, `validateProcessState`, `validateProcessStep` and
`validateProcessRecipe` inspect ordinary bounded JSON before semantic access and
return independent deeply frozen values. Generated provenance validation is
injected by trusted native code. `matchProcessState` preserves exact lot/input
species/phase/form/grade/assay requirements and dimensional/context constraints;
missing data stays unknown and quality/basis changes need reevaluation.

`assessRecipeProduct(recipe,spec,outputStateId,context,contracts)` returns separate
dependency, reaction, phase, form, grade, dimensions, conditions, equipment,
capacity, product-quality and accepted-quantity checks. Each has pass/fail/unknown
and bounded reason codes. It has no single feasible flag. Full linked reaction
records are recomputed by the trusted native `validateReaction` callback; a
serialized nominal-exact status is not authority. Process species metadata is
crosschecked against the recomputed reaction's composition/phase as well as IDs.
All required reactants/products and environmental supply availability are checked.

Conditions retain temperature and pressure intervals plus explicit atmosphere.
Equipment class, supported envelopes, declared batch load and capacity are
checked without inventing a setpoint or availability. Capacities initially use
mass or amount with explicit identical material bases. Durations are seconds;
active labor seconds are separately recorded from elapsed equipment time. An
application modeling multiple operators must preserve its labor basis rather
than assuming equality. Energy resources are physical J/eV quantities with
explicit batch basis; gas/solvent/water/consumable/waste amounts use supported
mass/amount units. Unsupported volume, throughput, monetary or other units are
diagnosed. No resource quantity becomes a price or a financial total.

Four conditional fractions are decimal strings with distinct definitions:

- Conversion: converted active reactant / active reactant input.
- Recovery: isolated target / converted target.
- Acceptance: accepted product / recovered product.
- Purity: active species / offered material.

Known fractions range from zero through one; unknowns retain reasons. Every
known assumption has its own evidence/assumption label. These values are never
silently combined into a global yield or applied repeatedly to every stream.
Purity thresholds compare entered decimals exactly, so a tiny deficit below one
cannot round into a passing assay. Physical interval comparisons reuse the
finite unit conversion registry with1e-10 relative/1e-12 absolute tolerance;
that tolerance is not an exact balance proof or purity relaxation. Unit equations
were verified in the property core against primary NIST SI definitions linked
in [properties](properties.md).

Accepted output port quantities remain declarations. The separate CD-029
forward evaluator must account for conversion, unreacted inputs, recovery,
impurities, rejected product, byproducts, waste, shared inventory, batch rounding
and capacity. This task deliberately leaves accepted quantity unknown until
that independent check. No monetary arithmetic or route search is performed.

The fixed profile permits2MiB/80,000 JSON nodes/depth32,256 states,64 steps,
64 ports/resources per step, four dimension axes, bounded reference lists and
physical magnitudes through10^15 in the entered unit. Validators reject extra
fields, accessors, cycles, nonfinite values, unsupported units, reversed ranges,
duplicate IDs, unresolved links and unsupplied dependencies.
`node scripts/check-process.mjs` runs strict semantic checks plus34 synthetic
cases on the authorized hosted runner and retains bounded
`process-evidence/report.json`. The hosted checker binds actual provenance and
Fraction-backed reaction validators only after environment/root guards. Local
first-party logic smoke tests use explicit fixture validator stubs and do not
claim actual dependency or generated-schema execution.
