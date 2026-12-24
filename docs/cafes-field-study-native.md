# Native CAFES field-study inspection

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
