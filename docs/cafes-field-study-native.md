# Native CAFES field-study inspection

## Choose an orbital from its stored energy table

Use the [native catalogue](../packages/sdk/src/cafes-catalogue-native.mjs)
to browse RHF orbital columns before requesting any spatial values.
Choose an exact sample and frame. Several records can share a formula.
The caller can show the table in source order and pass a chosen one-based
index to the existing field selector.

~~~js
import {
  listNativeCafesCatalogue, listNativeCafesOrbitalLevels, inspectNativeCafesCatalogue
} from '../packages/sdk/src/cafes-catalogue-native.mjs';

const {samples} = await listNativeCafesCatalogue();
const frame = samples.find(row => row.sampleId === 'qm9_000001:frame-000217');
const levels = await listNativeCafesOrbitalLevels(frame.sampleId);
console.table(levels.rows);
const chosen = await inspectNativeCafesCatalogue({
  sampleId: levels.sampleId, field: {kind: 'rhf-mo', index: 1}
});
if (chosen.sourceRecordSHA256 !== levels.sourceRecordSHA256 ||
    chosen.matrixSHA256 !== levels.matrixSHA256) throw Error('Selection changed');
~~~

The fixed agent method `cafes.catalogue.levels` takes the exact sample ID
string as its single argument, using protocol version 1. The reader verifies
the retained catalogue, compressed record, decoded record and stored matrix
shape. It hashes the matrix in its original order. Each row gives the column
index, energy in Hartree and supplied occupation. Null entries remain unknown.
Spin, the energy reference and frontier assignments stay unset. Do not infer
a transition energy or align different calculations from this table.

The [full retained check](../tests/cafes-levels-retained.mjs) matched
native and agent tables for all 100 frames, 59 distinct formulas and
9,237 rows. It also checked each last column against the single-field reader.
The [two-record check](../tests/cafes-native-catalogue.mjs) compares every
row to decoded source arrays and changes the requested frame and orbital
while a read is in flight. Neither check calls a solver or evaluates a grid.
These local observations cover the retained subset only.

The [CAFES source](https://zenodo.org/records/23068308) by Tenghui Li and
Chong Sun is credited in the retained catalogue under CC BY 4.0. Preserve
the returned attribution and transformation notice when sharing observations.

## Inspect retained studies

The application-free SDK entry is `packages/sdk/src/cafes-field-study.mjs`.
It exports `inspectCafesFieldRecords(records, signal?)` and
`inspectCafesFieldPackage(text, signal?)`. The fixed agent at
`packages/sdk/src/cafes-field-study-agent.mjs` accepts protocol version 1
methods `cafes.field-study.inspect` and `cafes.field-study.inspect-package`,
each with one argument.

Inspection validates retained record and research-package integrity. Results
remain untrusted, with no execution, import, or replay authority. Source
attribution and the explicit unembedded payload/runtime declarations remain
visible. The package may contain other project evidence, so review it before
sharing. A record hash does not establish scientific accuracy or authenticate
the source observation.

The hosted native fixture uses an explicitly caller-authored, unverified
observation and the existing project store and package exporter. It checks SDK
and agent parity, tampering, cancellation and zero network access. It does not
evaluate a CAFES field or embed source payloads.

## Native retained-field evaluation

The separate application-free [catalogue entry](../packages/sdk/src/cafes-catalogue-derived.mjs) exports `listNativeCafesCatalogueFields(signal?)` and `inspectNativeCafesCatalogueField(selection, signal?)`. It evaluates stored source fields using the existing bounded QH9 evaluator. No electronic-structure solver runs. A selection has `sampleId`, `field`, `indices`, and an `index` for `rhf-mo` only. Indices are zero-based grid voxels; the RHF orbital index is one-based.

```js
import {listNativeCafesCatalogueFields, inspectNativeCafesCatalogueField}
  from '../packages/sdk/src/cafes-catalogue-derived.mjs';

const catalogue = await listNativeCafesCatalogueFields();
const sampleId = 'qm9_000005:frame-000347';
if (!catalogue.some(row => row.sampleId === sampleId)) throw Error('Sample unavailable');
const mo = await inspectNativeCafesCatalogueField({sampleId, field:'rhf-mo', index:1, indices:[0,1,3,7]});
const density = await inspectNativeCafesCatalogueField({sampleId, field:'ccsd-density', indices:[0,1,3,7]});
```

The [fixed agent](../packages/sdk/src/cafes-catalogue-derived-agent.mjs) accepts `cafes.catalogue.derived.list` with no arguments and `cafes.catalogue.derived.inspect` with one selection in a version 1 envelope. The [predeclared cohort check](../tests/cafes-retained-cohort.mjs) and [hosted result](https://github.com/wowo515151/crystal-developer/actions/runs/51472053305) at `fcc95a8c` compared 10 retained records for each field type with SDK/agent parity. All 20 completed, with five negative checks. This establishes bounded stored-field evaluation only. Convergence is inapplicable and independently validated observations remain zero. No all-field accuracy claim follows.

The [optional owned-workbench catalogue](cafes-browser-field.md#optional-owned-workbench-catalogue) and [source notice](../electronic-pipeline/fixtures/cafes-qm9/NOTICE.md) describe provisioning and Li and Sun's CC BY 4.0 attribution. The default public build does not provision this catalogue.

## Exact-version native replay

`packages/sdk/src/cafes-field-native-replay.mjs` exports
`issueCafesFieldNativeBaseline(selection)`,
`replayCafesFieldNativeBaseline(baseline)`, and
`inspectCafesFieldNativeBaseline(raw)`. The issuer checks the retained cohort's
hosted runtime profile, calls the existing stored-field evaluator, and returns
a caller-unverified baseline. An explicit replay accepts only the exact
baseline object issued in the same process and checks the pinned runtime and
selection before evaluating again. A serialized or imported baseline can be
inspected, but cannot be replayed or acquire authority.

```js
import {
  issueCafesFieldNativeBaseline,
  replayCafesFieldNativeBaseline,
  inspectCafesFieldNativeBaseline
} from '../packages/sdk/src/cafes-field-native-replay.mjs';

const baseline = await issueCafesFieldNativeBaseline({
  sampleId: 'qm9_000005:frame-000347', field: 'rhf-mo', index: 1, indices: [0, 1, 3, 7]
});
const replay = await replayCafesFieldNativeBaseline(baseline);
const inertSummary = inspectCafesFieldNativeBaseline(JSON.parse(JSON.stringify(baseline)));
```

This call path requires the exact hosted profile; it is not a local replay
recipe. The hosted [retained cohort and native replay check](https://github.com/wowo515151/crystal-developer/actions/runs/51511164848)
completed at source `c31b7f66bc5732d30372c0a07a30ef6bba8bf60e` with the
28-row profile `3a38b2a5fcbd361deb048006204a7bdfa1e43901bb00bd1538b9fb336d3b0505`.
It covered ten selected retained records per field type and one exact-version
RHF MO baseline/replay; the imported-copy and cancellation checks were
rejected. This is bounded retained-data repeatability evidence, not independent
validation or scientific qualification. It establishes no public, portable,
or browser replay interface.

## Filter retained field metadata

Call `findNativeCafesCatalogueFields` from
[`cafes-catalogue-derived.mjs`](../packages/sdk/src/cafes-catalogue-derived.mjs)
with one query and an optional abort signal. The version 1 agent method
`cafes.catalogue.derived.find` takes the same single query in its arguments array.

```json
{"protocolVersion":1,"requestId":"water-24","method":"cafes.catalogue.derived.find","arguments":[{"text":"H2O","field":"rhf-mo","index":24}]}
```

Use a blank text string to screen every retained record by method or a
sample ID fragment to narrow the source. Formula matching ignores letter
case and surrounding spaces. Supply a one-based integer from 1 to 256 for
`rhf-mo`. For `ccsd-density`, omit the index. The result gives total records,
text matches and compatible rows. An empty compatible list distinguishes
a matched formula with insufficient orbitals from an absent formula through
the matched count. Payload inspection remains explicit.
