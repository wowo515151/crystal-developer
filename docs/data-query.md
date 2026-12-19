CD-041/042 adds native bounded catalogue/query functions; public SDK capabilities remain unavailable. It consumes actual PackLoader-verified manifests and canonical shards. It does not acquire packages/data, discover URLs or imply universal materials coverage.

For a scalar filter, an unread property shard whose declared property IDs include
that filter, or whose ID list is empty, prevents a unique aggregate decision.
Loaded observations and their IDs remain available. An unread shard declaring
only other property IDs does not invalidate the decision. Loaded property records
must belong to any nonempty declared partition; a contradiction rejects the
catalogue because its partition metadata cannot safely scope queries.

`CatalogueRegistry` is created by trusted native application code with a same-origin reviewed pointer allowlist. Only `tutorial-solid-state@1` and `jarvis-curated@1` are supported, bound to their exact real/synthetic pack IDs and `/crystal-developer/data-packs/packs/<content>_v1-<64hex>/` immutable paths. Callers open by alias only. The manifest SHA256 is already trusted release configuration, not supplied by a guest. A broker will later wrap the verified class in a run-owned handle. No arbitrary URL/file path is accepted in a search.

Production pointers remain HTTPS-only by default. A constructor-only native loopback fixture option propagates explicitly to PackLoader and admits only exact canonical localhost/127.0.0.1/[::1] HTTP pointers. Source/provenance/license URLs remain HTTPS regardless of that option; remote HTTP and guest-supplied overrides are never admitted.

Opening loads the bounded reviewed compositions, phases, structures, specimens, properties, recipes and index kinds. Actual generated/native composition, phase, structure, specimen, property and complete identity-graph validators run. Recipe/index handling does not turn arbitrary JSON into scientific authority: real recipes are recomputed with the pinned CD-039 semantic review and remain phase-unresolved/quarantined, while synthetic catalogues/process/flow/cost inputs pass actual native validators. Missing property subjects in a complete graph fail. Each shard is transactional: a malformed later record rolls back that entire shard. Missing/corrupt shards return partial coverage with explicit shard IDs/reasons; missing manifests fail as unavailable. Record/shard/decoded-byte/time limits and cancellation are explicit. Native complete-graph limits remain enforced. Map views expose no mutation methods, records are recursively frozen, and `get(kind,id)` distinguishes not found in complete coverage from unavailable partial coverage.

`catalogue.studies()` exposes only validated `NativeRecipeStudy` inputs behind the verified catalogue class. Fields are ID, exact specimen/phase/recipe, explicit producer/history/cost-operation binding, native PlannerCatalogue/PlannerRequest, native MaterialFlowContext, one immutable CostScenario and its revalidated illustrative selected flow. Process recipes, all AND input species, composition/phase links, actual specimen histories, ProductSpecs and common baseline content are checked; request syntax is exercised through actual `planRoutes`. `createMoney` is a trusted native service required to validate cost-study shards. Context reaction maps are read-only native views. Complete identity/record coverage is required before study inputs are exposed. Expected/observed answers, Pareto outputs and case oracles are removed before storage and cannot be obtained from these accessors. A fresh solver/economic evaluation still determines runtime outcomes; precomputed statuses are not authority.

`sourceRecipes()` exposes only re-reviewed real metadata with its original source references and explicit quarantined composition-only links. `indexes()` projects coverage/lookup/alias metadata and strips reference oracle fields. Index relationships are checked against actual loaded material/recipe records. Neither a formula label nor a publisher polymorph lookup grants a phase join or executable recipe. The source expected/observed fields remain inspectable in the separately hashed publication artifact for independent conformance; they are absent from native solver inputs.

`searchMaterials(catalogue, request, services, options)` accepts the public-compatible example:

```json
{"properties":[{"id":"zt","at":{"temperatureK":500},"minimum":0.5}],"evidencePolicy":"tutorial-records","unknown":"separate","limit":100}
```

The native catalogue is passed separately instead of a guest CatalogRef. Optional filters are elements, explicit positive-integer composition ratios, exact phase IDs and subject kinds. Formula labels never establish chemical/phase identity. Composition amounts/bases outside the bounded integer-query profile stay unknown; there is no float normalization. Property predicates are scalar minimum/maximum only, with documented canonical units (ZT1, gap eV, density kg/m3, S uV/K, conductivity S/m, total thermal W/(m*K), modulus GPa, melting K, absorption1/m). Unsupported property IDs, budgets, limit truncation, deadline and cancellation are visible in query coverage. No hidden default scientific evidence policy is supplied.

Every phase, structure and specimen is a distinct row unless explicitly filtered. Property records join only on their exact declared subject kind and ID. A specimen ZT never transfers to its phase, structure or another specimen sharing that phase. `tutorial-records` accepts only exact, explicitly synthetic evidence and asks the actual specimen's already declared intrinsic observation context plus requested temperature. It does not invent missing conditions. `reviewed-source` requires reviewed/independently tested scientific origin, exact phase evidence and explicit compatible conditions; unresolved real records stay unknown. Full raw records, units, methods, source snapshots, uncertainties and every observation ID remain available separately.

`selectPropertyObservations` reruns native validation/applicability and preserves every relevant observation ID. Multiple compatible observations are unknown even if values coincide; conflicting or unresolved observations are never averaged or silently preferred. Curves/tensors are not reduced to a scalar at a requested point. A scalar gap is not optical/direct evidence. Unknown values are tagged with reasons, never zero. Generated MaterialRow is the authoritative projected wire shape: distinct subject, phase/composition IDs, optional actual specimen/structure ID, form status, ZT summary/context/observation IDs, catalogue/input hashes and provenance. Other scalar filter evidence remains in native decisions/raw observations without adding uncontracted MaterialRow fields.

The candidate R1 SDK also provides `properties.selectConditioned` for explicit
physical-condition queries. Pass the run-owned catalogue and a material collection
from `materials.search`, then filters such as
`{"id":"optical_absorption_coefficient","conditions":{"temperature":{"value":300,"unit":"K"},"frequency":{"value":5e14,"unit":"Hz"},"direction":"x","tensorConvention":"declared Cartesian","form":"film","measurementMethod":"declared method"},"minimum":100}`.
The bounds use the registry's canonical unit (1/m for absorption); the example
conditions are illustrative and do not establish any measured observation. Supply
the evidence and unknown policies and row limit as for `properties.select`.
Conditions are compared with the existing applicability and unit-conversion
rules. Missing or different conditions, conflicting observations and relevant
unread property partitions withhold selection. The returned selected/unknown
collections preserve original records and source units. The legacy method keeps
its name and wire request schema; its shared handler now also validates empty
subject queries, rejects duplicate property IDs, and withholds scalar selection
when relevant property partitions are unread. These are behavioral corrections,
not a claim of identical legacy results. This candidate profile does not enable the
capability by default or qualify a physical model.

Results separate matches/unknown and retain exclusion counts, unresolved identity subjects, observed record lineage and exact finite-pack coverage. Missing shards do not become empty-success assertions. Native query results are branded for `pageMaterials`; paging supports bounded offsets/limits and an explicit top-level projection allowlist only. Serialized/forged results and prototype projections are rejected. Projection is a native helper; public adapters must validate their generated page DTOs separately.

`node scripts/check-data-query.mjs` is hosted-only and guards before dependency execution. It materializes no packages itself, runs strict TypeScript semantics with `skipLibCheck:false`, then uses actual generated validators, native ZT derivation and PackLoader over hand-authored synthetic fixtures. Cases cover both500K specimens, thresholds, exact count/label disagreement, subject isolation, wrong temperature/evidence policy, duplicate observations, curves, missing/corrupt/invalid-later-record shards, limits, cancellation, immutable getters/paging/projections, unsupported IDs, forged classes and accessor rejection. JSON evidence is `data-query-evidence/report.json` with source/run identity and source hashes. This is not deployed-origin/cache proof or scientific model-quality validation. Cooperative yields are not Worker CPU isolation; that remains an explicit later boundary.
