# Save and reopen an inspected band study

Run the local, fixture-only example from `.source` with Node 24:

```sh
node --input-type=module -e "import { loadInspectedBandStudy } from './examples/inspected-band-study.mjs'; const study = await loadInspectedBandStudy(); console.log((await study.projectInput(study.requests.projection)).energyEV); console.log((await study.projectInput(study.requests.energy)).projectionGap);"
```

The example reads the fabricated [projected slice](../examples/materials-project-bands-synthetic-slice.json)
and its independent [receipt](../examples/materials-project-bands-synthetic-receipt.json).
It constructs a projection-free sibling from those documented fixture bytes and
pins that sibling's exact export digest plus its method, source and rights record
digests independently. Neither request has provider credentials or network access.

For caller supplied local selections, use `createInspectedBandStudy` with two
independent groups. Each group has `selection` (the saved `{expected, selection}`
receipt) and `sliceText` (the exact bounded text read from its local file). The
projection group may include site/orbital projections; an energy-only sibling
must retain `siteId: null` and `orbital: null`. The constructor bounds the inputs,
preserves both saved selections, and returns a typed `plan` for the existing
`runCheckpointedStudy` host. The host still owns operator admission, permissions,
checkpoint custody, and persistence. `projectInput` is only the existing bounded
reader used by the host for the selected input. The constructor snapshots the
selection and pins. To edit a study, create a new request from a copy. The
returned `study.invoke` handles the two `MaterialsProjectBandInspection@2`
nodes and their `Pair@2` consumer. The version change gives prior checkpoints
a different graph digest.

The read-only headless command loads two saved selection and slice pairs directly
from local files and uses that constructor plus the existing SDK reader:

```sh
node apps/headless/commands/inspect-materials-project-band-study.mjs \
  phase-a-selection.json phase-a-slice.json \
  phase-b-selection.json phase-b-slice.json
```

It returns one status per sibling. An invalid or stale saved selection does not
hide a valid other sibling; any unavailable sibling makes the command exit with
status 1. Default output contains phase status, whether a projection exists,
and explicit unverified provenance/rights labels. It omits source bodies,
selection labels, coordinates, energies, raw projection values and stable
export/inspection digests. Add `--include-values` after the
four paths to display the selected energy and raw projection values. Add
`--include-private` to display the two stable digests. The options may be
combined in either order after all four paths. Empty paths, misplaced flags,
unknown options and repeated options fail before opening inputs. Prefix local
filenames beginning with `--` with `./`. This command
only inspects inputs; it does not execute the typed plan or grant source, rights,
or solver authority. Each pair is bounded and inspected independently, so a
structurally overlarge or malformed sibling does not suppress a valid result.

To trace a value back to the supplied calculation, append all three flags
`--include-values --include-private --include-trace`. The trace exposes material
and task IDs, record digests, coordinates, the energy reference and the projector
description. Keep that output with the local study. The command rejects a trace
request without both disclosure flags.

Read `trace.selection` for the local band, point, site and orbital. Use
`trace.sourcePosition` for the original zero-based indices, including the
occurrence of a repeated path endpoint. A missing index map gives `null`.
In the synthetic example, local site 2 and orbital 1 map to original site 9
and orbital 3. The raw weight 2.2 is unnormalized. Check `pointMatched`,
`checkedEntries`, `projectorMatched` and `orderCheck` before interpreting it.
`pinnedRecords` lists the record digests checked against the receipt. Verifying
the underlying records requires the separate offline custody check. Each
phase follows its input files even if the energy-only slice is supplied first.

```js
import { readFile } from 'node:fs/promises';
import { createInspectedBandStudy } from './examples/inspected-band-study.mjs';
import { runCheckpointedStudy } from './packages/chains/src/study-checkpoint.mjs';

const group = async (selectionPath, slicePath) => ({
  selection: JSON.parse(await readFile(selectionPath, 'utf8')),
  sliceText: await readFile(slicePath, 'utf8')
});
const study = createInspectedBandStudy({
  projection: await group('phase-a-selection.json', 'phase-a-slice.json'),
  energy: await group('phase-b-selection.json', 'phase-b-slice.json')
});
// Call from the native host with its attempt pins, permission check and atomic publisher.
export async function inspectPair(owner, authorize, publish, signal) {
  const run = await runCheckpointedStudy(study.plan, owner, { authorize, publish, invoke: study.invoke }, {}, signal);
  return run.settlement.outputs.find(row => row.id === 'Pair')?.artifact?.value ?? null;
}
```

When a saved receipt has `expected.inspectionSHA256`, the reader requires that
exact digest to match the current bytes, pins, and selection. A changed selection
must be freshly inspected and saved before replay. These inputs are local caller
data; this path neither authenticates provenance or rights nor qualifies either
phase as an independent scientific measurement. The test below exercises the
plan with permission-aware checkpoint reuse, restore, revoked reuse, and inert
project reopen using fabricated inputs.

### Interpret the two energies

The detailed CLI trace and the checkpointed Pair use the same comparison.
Read `energyAgreement` together with `reason`. A result of `true` or `false`
compares the supplied eV values exactly at the same mapped occurrence. A result
of `null` withholds that comparison. For example, the sample path visits the
same coordinates twice, at source indices 12 and 58. Identical energies there
still give `DIFFERENT_OCCURRENCE`.

Both readings need a matched source point. The comparison checks the material,
task, ordered structure, method, source digest, spin, original band and point,
sampling, coordinates, unit and energy reference. Different source digests
withhold agreement even when both files quote the same number. A missing site
projection leaves `rawValue` null and retains the energy and projection gap.
If one request fails, inspect the successful sibling directly. The chain skips
Pair and the detailed CLI trace reports `MISSING_BRANCH`.

The test [inspected-band-study.test.mjs](../tests/inspected-band-study.test.mjs)
uses the existing SDK band reader and checkpointed study host. It changes one
fabricated projection value and its independent source pins, then separately
adds a trailing newline to show the export-digest-only case. Trusted recovery
uses independently held checkpoint custody. A denied live reuse of the energy
sibling leaves its artifact unavailable while the projected branch result
survives. Successful recovery reuses the unchanged energy sibling; its ordered
results and dependent summary match a clean run. The summary compares the two
supplied energies and carries the projection gap. Both band results remain
caller supplied values: raw projection is not normalized, source and rights
are not verified, and no physical qualification is claimed.

The test saves settlement metadata through the owned project store. Whole
project export requests permission both before preparation and for the exact
package digest before release. The archive retains prior project revisions,
so inspect what it contains before approving that export. The SDK input strings
and native checkpoint custody are not written into study metadata. Reopening
also reads the saved, versioned reuse observation through the same chain
validator used by native and serialized-agent inspection. Legacy records
without that field remain visibly distinct from an observed empty reuse list.
The recovery comparison CLI exercises both interrupted-to-recovered and
recovered-to-clean reopen paths and emits only reuse/dispatched counts.
Reopening only inspects package structure and settlement integrity; it supplies
no authority to execute or resume a study. A denied whole project release
fails closed.

Before recovery, compare both sets of bound requests with the shared planner.

```js
const forecast = await planInspectedBandEdits(previous.requests, edited.requests);
if (forecast.definitionSHA256 !== savedSettlement.record.binding.definitionSHA256) {
  throw Error('The saved graph differs from this study.');
}
console.table(forecast.invalidated.map(row => ({
  node: row.nodeId, inputs: row.reasons.map(change => change.input).join(', ')
})));
```

Import `planInspectedBandEdits` from the example module. It compares the actual
requests at each named input, including any added inspection pin. Replacing the
projection slice with an energy-only slice in the same slot affects Projection
and Pair. Swapping the two inputs affects all three nodes. The definition digest
includes the exact operator versions. The host must still check the saved
artifacts and authorize reuse independently.

The example also exports `explainInspectedBandProjectionChange(previousRequest,
nextRequest)`. It validates both fixture requests with the existing SDK reader
and uses the shared chain invalidation planner to name `Projection.request`,
the affected `Pair.projection` consumer and the independent `Energy` sibling.
It checks the reader's inspection identity as well as the exact export digest,
so a changed site, orbital or band selection invalidates the correct branch
even when the export bytes match. A byte-only digest change is reported
separately from a changed selected raw value. Energy-only slices report that
site projections are unavailable and trace their input through
`Energy.request` to `Pair.energy` without dereferencing a missing value. Each
case preserves the independent sibling after its artifact integrity check.
The explanation contains no input body, raw value or selection labels and
invokes no study operator. Invalid export pins or stale selections fail closed.
Pass a third argument of `'energy'` or `'projection'` when the bound port is
known. The two-argument form infers a port from the data for a single edit.
Use the two-input planner for a complete checkpoint comparison.

The recovery regression also changes only the selected site and orbital under
the same source bytes and export digest. Trusted checkpoint recovery reinspects
that request, stores the newly selected value and updates Pair while reusing
Energy. Its ordered settlement and output equal a clean run. A host that denies
Energy reuse leaves Energy unavailable and Pair skipped; the completed
Projection result remains available, with no prior selected value in recovered
outputs.

The CD-077 controls in the same test hold the Energy result until the shared
run is cancelled after Projection's host checkpoint. The late Energy value is
discarded: it has no artifact, creates no second checkpoint, and does not move
the first unavailable position. Trusted recovery reuses the pinned Projection
and matches a clean run. A separate Node child persists ordered successful
Projection and Energy results through the existing `guardedStudySlot`, with
the checkpoint body and receipt in separate SQLite files. It reaches the Pair
dispatch, then exits. A fresh process reads the private receipt, resumes Pair,
and matches the clean settlement and output order. The tamper control changes
Energy to a forged value and recomputes its row digest, canonical body and body
pin; the unchanged receipt ledger still rejects the body. Explicit permission
checks remain in place for open, publish, confirm and read operations. These
are authored software fault controls over fabricated values; they do not
establish scientific novelty, physical feasibility, durability beyond the test
host, or full CD-077/CD-076 acceptance.

Run the focused integration checks from `.source`:

```sh
node --test tests/inspected-band-study.test.mjs tests/study-project-recovery.test.mjs tests/materials-project-bands.test.mjs tests/chain-invalidation.test.mjs
```
