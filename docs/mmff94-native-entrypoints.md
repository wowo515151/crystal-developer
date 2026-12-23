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
```

`selection` contains the four SHA-256 values under `study`, `descriptor`,
`baseline` and `replay`. The bounded exporter rejects unrelated records. The
package remains incomplete with reference-only dependencies and unresolved
item-specific rights. Inspect before sharing private captures. Missing pinned
assets do not trigger acquisition. New runtime@2 baselines bind the declared
Node executable, fixed native first-party source graph and OCL asset pins before
and after execution. Runtime@1 baselines remain inspectable and replay rejects
them as a runtime mismatch. The [inert source closure check](../scripts/check-mmff94-native-source-closure.mjs)
checks literal project imports and the fixed worker edge. OS libraries and the
internals of Node and OCL remain unbound. The engineering tolerances are
1e-4 kcal/mol and 2e-6 Å, with matching method and atom labels. Imported
records grant no execution authority.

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

The [hosted package check](../scripts/check-pubchem-mmff94-research-package.mjs),
[workbench check](../scripts/check-pubchem-mmff94-workbench.mjs) and
[standalone guide](pubchem-mmff94-standalone.md) show the tested boundaries.
