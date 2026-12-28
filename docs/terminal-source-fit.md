# Compare a terminal hypothesis with one retained source

Use [reviewIssuedTerminalSourceFit](../packages/sdk/src/terminal-source-fit.ts) with an existing native
result from the [declared terminal service](../packages/chains/src/candidate-proposal-service.ts).
Select one retained hypothesis ID and one source key. The service-local identity guard rejects a
copy, failed execution or foreign result. Keep its execution, definition and input hashes with the review.

The owned workbench now offers that review next to the synthetic terminal run. Pick one issued
hypothesis and one of the three source contexts. The native SDK binds the selection to the exact
candidate, candidate phase, output state, requested and declared output forms, selected path operations,
template pack digest, and terminal execution/definition/input hashes. A change to terminal selection,
seed, requested form or budget clears the live result. The review never accepts a copied terminal result.

`issueAndReviewTerminalSourceFit` and the serialized `candidates.terminal.source-fit` agent method
issue the terminal and assess the selected hypothesis within one native call. The headless
`terminal-source-fit` command uses the same path. The request contains only a terminal request,
hypothesis index and source key: it cannot inject a terminal result, licence assertion, product-form
assertion or lot. Once serialized, the returned record is data and cannot be replayed as an issued
capability. Its source-rights binding keeps the source-record hash and declared licence while leaving
reuse verification and redistribution false. Its lot binding is explicitly null; no physical lot is
inferred. The record digest checks integrity only.

```js
const review = reviewIssuedTerminalSourceFit(result, hypothesisId, 'confined-kcl');
const {requiredReactants, products, processChecks, missing, reasons} = review.review;
```

The [display projection](../packages/candidates/src/terminal-source-fit.ts) accepts the assessed fields for
offline review. It treats those fields as supplied data. Use the native export when verifying issuance.
Both readers keep the pack digest, retained decision, choice and candidate identity. They reuse the
[terminal recipe](../packages/candidates/src/terminal-hypotheses.ts), its conservation record and exact
output assessment. The selected conversion and bound transfer steps supply the operation list. Growth
on another branch cannot fill a missing growth operation. A powder output cannot stand for a film,
single crystal or dense ceramic. A wafer requires a distinct product specification outside this request vocabulary.

| Source key | Observation | Missing evidence |
| --- | --- | --- |
| magnesite | Mixed ore held at 400 °C for 1,800 seconds. Diffraction peaks indicate periclase. | Feed purity, atmosphere, measured gas and accepted product fraction. The nominal carbon dioxide coproduct is inferred. |
| confined-kcl | Aqueous KCl evaporating between glass plates at 21 ± 1 °C. Authors describe cubic rock salt. | Feed production, dwell time and independent phase confirmation. The authored elemental conversion and the confined solution have different inputs. |
| electrodeposited-film | The retained directional property point concerns an oriented Bi₂Te₃ film class at 300 K. | Growth conditions, unique specimen identity and transfer to a specific structure. The measurement temperature supplies no deposition temperature. |

Each source record carries its original credit, licence and scope. See the [magnesite record](../packages/candidates/reference/mgo-magnesite-calcination-analog.json),
[salt record](../packages/candidates/reference/kcl-confined-evaporation-analog.json) and
[film snapshot](../packages/data/src/te-bi2te3-reference.mjs). Source selection never appends an analog to the template.
The existing KCl proposal-specific guard remains necessary to claim an issued KCl prototype match.

The exact integer composition comparison deliberately leaves non-reduced formulas unresolved.
A blocked row identifies missing or conflicting evidence. Context-only means that even a nominal match
leaves formation energy, kinetics, phase selectivity, physical growth, yield and joint inventory unresolved.
The [controls](../tests/terminal-source-fit.test.mjs) project the authored demonstration into inert cases.
The example has no physical route authority. The integration checks the existing first-party terminal
issuer and reviewed source projection; it does not admit the synthetic template, create a physical
process, validate a lot, or establish scientific qualification. Native execution and type checking are
covered by the focused local controls; hosted coverage remains open.
