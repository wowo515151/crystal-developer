# Native MMFF94 entrypoints

The private `@crystal/sdk` package uses explicit source-module imports. These
examples assume the repository root as the module location and Node 24.22.3 in
the reviewed GitHub-hosted environment. They do not install or acquire assets.
The execution examples are for the separately reviewed hosted scope only.
Do not stage or run a solver on the workstation.

## Select, then explicitly run

```js
import { preparePubChemMMFF94Selection } from './packages/sdk/src/pubchem-solver-selection.mjs';
import { runPubChemMMFF94Selection } from './packages/sdk/src/pubchem-mmff94-native.mjs';
import { createPubChemMMFF94Study } from './packages/chains/src/pubchem-mmff94-study.ts';
import { preparePubChemMMFF94GeometryChain, executePubChemMMFF94GeometryChain }
  from './packages/chains/src/pubchem-mmff94-geometry-chain.ts';
import { createMMFF94Descriptor } from './packages/chains/src/pubchem-mmff94-descriptor.ts';

// capture is a retained PubChem identity capture, not a CID alone.
export async function inspectSelection(capture, cid) {
  return preparePubChemMMFF94Selection(capture, cid);
}

// Invoke only after explicit authorization to execute on the hosted runner.
export async function runSelected(capture, cid, signal) {
  const selection = await preparePubChemMMFF94Selection(capture, cid);
  if (selection.status !== 'input-ready') throw Error(selection.reason);
  const run = await runPubChemMMFF94Selection(capture, cid, { signal });
  const study = await createPubChemMMFF94Study(capture, cid, selection.input, run.result);
  const prepared = await preparePubChemMMFF94GeometryChain(study, [0, 1]);
  const chain = await executePubChemMMFF94GeometryChain(study, [0, 1], signal);
  const descriptor = await createMMFF94Descriptor(study, [0, 1], chain.result);
  return { study, prepared, descriptor };
}
```

Preparation validates retained identity and input shape. Execution creates a
generated conformer from the selected SMILES, and can fail on missing runtime,
unsupported input, parameters, cancellation or resource limits. The geometry
indices refer to generated XYZ order. The descriptor does not establish
PubChem atom mapping, chemical accuracy or a global minimum. Study and imported
descriptor records remain caller-unverified.

## Version-bound replay and selected project package

```js
import { retainPubChemMMFF94VersionedStudy, inspectPubChemMMFF94ReplayBaseline,
  replayPubChemMMFF94VersionedStudy, inspectPubChemMMFF94ReplayResult }
  from './packages/sdk/src/pubchem-mmff94-replay.mjs';
import { exportPubChemMMFF94ResearchPackage, inspectPubChemMMFF94ResearchPackage }
  from './apps/headless/src/pubchem-mmff94-research-package.mjs';
import { inspectPubChemMMFF94ProjectPackage }
  from './apps/web/owned-workbench/pubchem-mmff94-project.ts';

// Explicit hosted execution. Retain the fresh replay separately from its baseline.
export async function hostedReplay(capture, cid, signal) {
  const baseline = await retainPubChemMMFF94VersionedStudy(capture, cid, { signal });
  const checked = await inspectPubChemMMFF94ReplayBaseline(baseline);
  const replay = await replayPubChemMMFF94VersionedStudy(checked, { signal });
  const receipt = await inspectPubChemMMFF94ReplayResult(replay, checked);
  return { baseline: checked, receipt };
}

// session is a dedicated project containing the selected study, descriptor,
// baseline and replay records. Inspection does not execute or fetch.
export async function inspectSelectedPackage(session, selection) {
  const sealed = await exportPubChemMMFF94ResearchPackage(
    session, session.state.project.revision, selection);
  return inspectPubChemMMFF94ResearchPackage(sealed.text, session.store.services);
}

// Generic owned-workbench export inspection; never executes a replay.
export async function inspectGenericProject(packageText) {
  const opened = await inspectPubChemMMFF94ProjectPackage(packageText);
  return { replayBaselines: opened.replayBaselines,
    replayResults: opened.replayResults, executed: opened.executed };
}
```

`selection` contains the four SHA-256 values under `study`, `descriptor`,
`baseline` and `replay`. The bounded exporter rejects unrelated records. The
package remains incomplete with reference-only dependencies and unresolved
item-specific rights. Inspect before sharing private captures. Missing pinned
assets do not trigger acquisition. New runtime@3 baselines bind the declared
Node executable, fixed native first-party source graph, OCL asset pins, and the
browser-safe replay-record inspector before and after execution. Runtime@1 and
runtime@2 baselines remain inspectable; explicit replay accepts only runtime@3
and rejects older records with RUNTIME_MISMATCH. The runtime@2 18-path source
list remains supported for inspection, while runtime@3 adds the record-inspector
path. The [inert source closure check](../scripts/check-mmff94-native-source-closure.mjs)
checks literal project imports and the fixed worker edge. OS libraries and the
internals of Node and OCL remain unbound. The engineering tolerances are
1e-4 kcal/mol and 2e-6 Å, with matching method and atom labels. Imported
records grant no execution authority.

## Generic owned-workbench package inspection

The owned-workbench helper inspectPubChemMMFF94ProjectPackage(text) returns
replayBaselines and replayResults alongside saved studies and descriptors. It
validates retained record hashes and baseline/result linkage, and reports
invalid caller-authored rows without running a solver. These summary fields
carry executed=false and authority=none.

The [hosted package check](https://github.com/wowo515151/crystal-developer/actions/runs/51490860921)
at source a76eeb530abf6f055524a79dc90ef0febf9ffbec inspected one baseline and
its linked replay result through this helper. The check ran the helper in the
hosted package workflow; it did not observe browser rendering. The fixed
serialized MMFF94 agent still exposes only select and run; this is an
owned-workbench project-package inspection interface, not an agent inspection
method or a full replay qualification.

## Serialized agent

```js
import { dispatchPubChemMMFF94Agent } from './packages/sdk/src/pubchem-mmff94-agent.mjs';

export async function selectForAgent(capture, cid, signal) {
  const request = { protocolVersion: 1, requestId: 'selection-1',
    method: 'pubchem.mmff94.select', arguments: [{ capture, cid }] };
  return JSON.parse(await dispatchPubChemMMFF94Agent(JSON.stringify(request), signal));
}
```

`pubchem.mmff94.run` uses the same argument shape and explicitly executes.
The dispatcher rejects extra options, unknown methods and malformed requests.
It returns a bounded protocol response with `ok` and either `value` or
`error.code`. Cancellation can report `CLEANUP_UNCONFIRMED` if worker exit
acknowledgment exceeds its bound. No arbitrary path, URL or runtime is accepted.

The fixed agent method pubchem.mmff94.inspectProjectPackage accepts exactly
{ packageText } and returns compact hashes, baseline/result linkage, integrity
status and runtime format. It returns no captured project or result bodies,
grants no execution authority, and never runs a replay. This method is available
through the fixed agent module in the full repository source checkout used by
its hosted workflow; a standalone SDK package distribution is not qualified
here.

The [hosted package check](../scripts/check-pubchem-mmff94-research-package.mjs),
[workbench check](../scripts/check-pubchem-mmff94-workbench.mjs) and
[standalone guide](pubchem-mmff94-standalone.md) show the tested boundaries.
