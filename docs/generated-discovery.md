# Native generated discovery

The generated campaign selects only native-owned prototype/policy pairs and
retains the generator's exact traversal, candidate, and unvisited denominators.
Its native host factories capture admitted model/table identities and conditions
before execution. Resume requires the same host binding and native handle.
Serialized evidence is descriptive and cannot grant resume or model authority.
Use `createNativeGeneratedDiscovery({ pv, te, ceramic })` to capture optional native
bindings in one host. The individual PV and TE factories remain compatible
wrappers. Each domain uses its own model and context; a new host cannot resume
another host's handle.

The thermoelectric host prepares each generated candidate with the existing
native feature service and evaluates up to four admitted models. Matching
Seebeck, conductivity and either total thermal conductivity or both components
are required for conditional scalar PF/ZT arithmetic. The declared temperature,
direction, tensor convention, carrier, doping, form, electrical boundary,
relaxation and measurement method must match the model contexts. Missing or
ambiguous heads remain unknown. Synthetic models abstain. No parent property,
measured curve or specimen identity is inherited.

The shared scalar arithmetic retains unknown uncertainty propagation and grants
no physical admission or device-efficiency claim. Per-candidate failures retain
the generated decision and allow later entries to continue. Cancellation is
observed at entry boundaries, preserving completed rows for native resume.
The ceramic binding evaluates admitted bulk, shear and direct-density heads.
Matched subject, method/version, form, thermodynamic treatment and averaging
are checked by the existing elastic derivation. Static treatment has no
temperature claim. Unrelaxed cell volume is never equilibrium density.
Strength, porosity, manufacturing and thermal shock remain unassessed.

The standalone generated-route-cost module is an unqualified source experiment.
It is not connected to the native discovery host. Its hosted qualification failed
before the route/cost check executed. No route or cost admission is established.

The optional `terminal` host binding selects the installed synthetic
JVASP-8555 terminal demonstration pack and an explicit form and bounded budget.
It consumes the original live proposal authority internally. A copied proposal
or campaign cannot authorize terminal generation or resume. Each entry retains
its selected and excluded candidate IDs and the terminal choice accounting.
The demonstration pack has partial precursor coverage and no admitted producers
or purchases. Outside-domain candidates, missing coverage and unfinished
budgets remain explicit. Hypotheses are incomplete and never become producers,
manufacturing recipes, property predictions or physical qualification.

## Retained parent discovery and ranking

The [bounded hosted check](https://github.com/wowo515151/crystal-developer/actions/runs/51473806888) at `b1819c22` uses the two native-owned JARVIS selections. The complete callable example is [`tests/candidate-discovery-ranking-bounded.mjs`](../tests/candidate-discovery-ranking-bounded.mjs). Its [prior failed run](https://github.com/wowo515151/crystal-developer/actions/runs/51473566320) used an asynchronous assertion for synchronous request validation. The correction preserved the criterion.

The opt-in native SDK can run a campaign without a model binding.

```js
import {createNativeGeneratedDiscovery, generatedDiscoveryMethod}
  from '../packages/sdk/src/generated-discovery-native.ts';

const selections = [
  {parentId:'JVASP-8555', policyId:'policy:JVASP-8555-Na-K',
   runId:'run:bounded-kcl', seed:'seed:bounded',
   budget:{maxCandidates:2,maxTuples:2,maxSiteVisits:4}},
  {parentId:'JVASP-5', policyId:'policy:JVASP-5-Ti-Zr',
   runId:'run:bounded-zro2', seed:'seed:bounded',
   budget:{maxCandidates:2,maxTuples:2,maxSiteVisits:12}}
];
const host = createNativeGeneratedDiscovery({});
const live = await host.run({method:generatedDiscoveryMethod, id:'discovery:retained-pairs',
  entries:selections.map((selection,i)=>({id:'entry:'+i, domain:'ceramic', selection}))});
const candidates = live.evidence.rows.map(row => row.proposal.batch.candidates[0]);
```

This example requires the reviewed native TypeScript host. The campaign retains hypothetical, unrelaxed candidates and reports missing candidate-bound evidence. The hosted check also covers duplicate and budget-limited entries, an invalid request, cancellation and fixed-agent parity. Three candidates were generated including the duplicate, two tuples remained unvisited, and one invalid entry failed.

For a separate finite ranking, use `rankNativeCandidates` from [`ranking-native.mjs`](../packages/sdk/src/ranking-native.mjs). The example test binds each selected candidate's phase with `properties:[]` and requests a density metric and minimum constraint. Both rows were `missing`, both constraints `unknown`, and the frontier empty. The fixed `candidates.generate` and `ranking.evaluate` agents matched their native counterparts. The [candidate agent](../packages/sdk/src/candidate-proposal-agent.mjs) inspects retained discovery evidence but cannot issue a live discovery handle. No measured property, model qualification, novelty or physical acceptance follows.
