# Screen selected thermoelectric state points

A comparable periodic mesh describes sampling and the declared units for Seebeck and
conductivity divided by relaxation time. That declaration alone leaves power factor (PF)
and dimensionless ZT unknown. The candidate screen checks a separate set of retained
longitudinal scalar curves at one exact state point per selection. It never multiplies
a grid label by an assumed relaxation time to create absolute conductivity.

## Native and agent use

```js
import { createThermoelectricScreen } from '../packages/sdk/src/thermoelectric-screen.mjs';

const screen = createThermoelectricScreen({ retention, records });
const query = { selections: [{ recordId, target }, { recordId: otherId, target: otherTarget }] };
const report = await screen.inspect(query, signal);
const reply = JSON.parse(await screen.dispatch(JSON.stringify({
  protocolVersion: 1, requestId: 'study1', method: 'catalogue.thermoelectric-screen', arguments: [query]
}), signal));
```

The native host supplies custody independently. Each retained record contains
`{recordId,target,series,curveTexts}`. Use the exact `{selected,reports}` object
accepted by [periodic transport review](periodic-transport-review.md) and original
approved curve JSON strings. A retention row supplies the record ID, SHA-256 of
canonical JSON for that entire record, source record, electronic source digest, paper ID,
ordered mesh file digests, purpose and exact byte approvals for each curve. See
[the fixture and pin format](../tests/thermoelectric-screen.test.mjs) for field names.

These approvals belong to a trusted native host. Production hosts must obtain
them from an independently reviewed retained inventory. The test constructs pins from
synthetic controls solely to exercise matching. Deriving pins from an incoming request
would defeat the check. Only the query crosses the serialized interface. Exclude
held-out papers, source IDs, record IDs and digests, mesh digests and curve hashes
before arithmetic. Unreported aliases and undisclosed training overlap still require
independent custody review. These checks establish agreement with the host inventory,
not physical validity or permission to redistribute.

## Reading one row

* Use 1–32 ordered selections. Repeat a selection to receive a row at each position.
  Missing, held-out, ambiguous, mismatched or unsupported records have withheld rows.
  The wire envelope, oversized input or invalid host configuration can fail as a whole.
  Cancellation suppresses the entire response payload.
* Copy the exact selected mesh binding, including structure and phase, site mapping,
  method, energy reference, spin, reciprocal mesh family, basis digest, frame and
  component. Declare neutral cell charge and a positive density in cm⁻³ separately
  from n-type or p-type sign. Chemical potential, charged cells, unspecified spin sums,
  individual spin components, off-diagonal terms and general tensor coupling are outside
  this profile. Only a declared charge sum and decoupled longitudinal axis qualify.
* Match temperature in kelvin, density, volume in Å³ and the constant relaxation model.
  Both independent directional electrical curves need the same explicit positive
  relaxation time in seconds. The absolute conductivity must already be supplied in S/m.
  The record must independently bind its source, specimen, release and scalar state.
  Observations keep the input value, normalized value, exact source index and uncertainty.
  Neither interpolation nor uncertainty propagation occurs.
* The [existing matched-knot arithmetic](../packages/thermoelectric/src/derive.ts)
  retains PF with unknown ZT when thermal evidence is incomplete or ambiguous.
  Use either positive total conductivity or the electronic plus lattice pair in the same
  direction at the same knot. Open-circuit conditions apply to total and electronic
  thermal terms. The lattice contribution carries no electronic relaxation assumption.
  Do not add components to a total. A value that survives is conditional on the declared
  assumptions. Grid convergence, predictive accuracy and scientific admission are separate.

## Retained evidence boundary

The [silicon record](../packages/data/src/documentary-evidence/nist-jv1002-transport-observation-v1.json)
at 600 K and 10²⁰ n-type carriers per cm³ records diagonal Seebeck entries. The
[Bi₂Te₃ record](../packages/data/src/documentary-evidence/nist-jv25-transport-observation-v2.json)
reports a table zz component with unresolved specimen-axis mapping. Neither record
alone establishes independently admitted absolute conductivity and total heat conduction.
The [SnSe exclusion](../packages/thermoelectric/src/zhou-snse-thermal-join-check.ts)
retains the unknown thermal boundary and missing physical specimen join. Those records
remain separate. No default real candidate, fitted parameter, ranking, convergence
measurement, propagated uncertainty, independent benchmark or rights decision was added.
