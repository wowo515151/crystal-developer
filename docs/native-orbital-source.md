# Native orbital source inspection

The opt-in SDK entry `packages/sdk/src/orbital-source-native.mjs` exposes
`listNativeOrbitalSources(signal)` and
`inspectNativeOrbitalSource({ datasetId, fieldId, indices }, signal)`.
The adjacent declaration describes the returned observation. The serialized
agent entry `orbital-source-agent.mjs` accepts protocol version 1 methods
`orbitals.source.list` with no arguments and `orbitals.source.inspect` with
one selection. The default R0 and production guest remain unchanged.

The native host pins the installed baseline manifest and allows reviewed
archived-provider plain CUBE assets and the specific Materials Cloud neutral
Al electron-density field. The list reports manifest declarations.
Each inspection also checks the local compressed bytes and the decoded text
identity. Missing installed files remain unavailable. Caller URLs, paths,
providers, implementations and arbitrary source data are not accepted. No
network retrieval or stored-coefficient evaluator is used. The existing
native chain executor runs the fixed inspection operator.

The bounded result carries manifest, dataset, geometry, field and grid
identities, source declarations, observation time and at most 32 indexed
samples. The existing CUBE parser represents samples as Float32 and converts
grid coordinates to angstroms. The CUBE atom charge column is retained as
source data. It is not a validated formal charge or atom mapping. The
serializable observation can be retained as inert project evidence; it does
not confer native execution, model or scientific authority. Full field bytes
are not included in the observation.

Stored orbital values, electron density and valence density remain distinct.
No coefficients, wavefunction reconstruction, bonds, phase, normalization
or physical accuracy are inferred. The manifest declares the repository MIT
license and records upstream geometry provenance where supplied. That
declaration does not establish independent rights for contributed PubChem
geometry or authorize raw-data republication.

The Al record is CC BY 4.0, DOI `10.24435/materialscloud:1p-1m`.
Its density units use an explicit QE convention assumption. The valence versus
all-electron convention remains unresolved. NiO is held and is not eligible.

## Source-module example

These opt-in calls use the installed, pinned source tree in the reviewed hosted
environment. Imports assume a module at the repository root. Listing is inert.
Inspection explicitly reads and verifies the
selected local field. No provider request or electronic-structure calculation
is made.

```js
import { listNativeOrbitalSources, inspectNativeOrbitalSource }
  from './packages/sdk/src/orbital-source-native.mjs';
import { dispatchOrbitalSourceAgent } from './packages/sdk/src/orbital-source-agent.mjs';

export async function inspectAl(signal) {
  const listing = await listNativeOrbitalSources(signal);
  const selection = { datasetId: 'materials-cloud-al-neutral',
    fieldId: 'neutral-electron-density', indices: [0, 1] };
  const observation = await inspectNativeOrbitalSource(selection, signal);
  const request = { protocolVersion: 1, requestId: 'al-1',
    method: 'orbitals.source.inspect', arguments: [selection] };
  const response = JSON.parse(await dispatchOrbitalSourceAgent(JSON.stringify(request), signal));
  return { listing, observation, response };
}
```

The fixed agent also accepts `orbitals.source.list` with `arguments: []`.
It rejects extra options, arbitrary paths and unknown methods. Indices must be
unique, in range and at most 32. A manifest listing does not prove that a
field is installed. Missing or corrupt data and cancellation remain explicit
failures. Observations are inert evidence, not authority to execute or save.

The earlier fixed hosted qualification covers water MO and density, methane MO,
manifest selection, closed requests and bounds, and pre-aborted SDK/agent
calls. It compares samples to the existing CUBE parser and checks transport
and semantic parity. It does not establish scientific accuracy, general
provider coverage, strict TypeScript qualification or a production guest.

The [hosted run](https://github.com/wowo515151/crystal-developer/actions/runs/50704311754)
passed at source `74f58832827abe8cbc1a0141550634cc5c8b183a`.
The 21-member pinned graph includes the manifest and three selected compressed
fields. The official aggregate and step logs contain identical complete
report markers. The full checkout can select other eligible installed
manifest fields. Those fields were not evaluated in this cohort.
