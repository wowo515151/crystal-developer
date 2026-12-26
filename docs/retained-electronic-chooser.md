# Retained electronic output chooser

The SDK and serialized agent expose the same read-only chooser. It accepts either `record-first` or `method-first`, an output ID, an exact retained `structureId` or `null`, and the existing bounded text/formula/availability filter scope. `method-first` currently offers only the retained index identity `JARVIS-WTB 3D v1` and its three exact filename matches. `record-first` can list all 28 retained structures. Formula is a display and filter field; callers must keep and submit the exact `structureId` for any later source-bound check.

```js
import { inspectRetainedElectronicChooser } from '../packages/sdk/src/retained-electronic-chooser-native.mjs';

const result = await inspectRetainedElectronicChooser({
  mode: 'method-first',
  output: 'orbital', // catalogue | orbital | density | spectrum | motion | transport | dynamics
  structureId: null,
  scope: { text: '', formula: '', availability: 'all' }
});
```

For a serialized agent, send protocol version 1, method `catalogue.electronic-chooser`, one argument with the same object, and a bounded request ID. The method and record modes are offered controls; they are not caller evidence. `callerProof` explicitly remains unprovided until a separate supplied-input checker accepts source-bound metadata.

Each output returns a stable route ID, human label, units or an explicit unknown, and one of `available-now`, `needs-supplied-metadata`, or `scoped-unsupported`. Discovery itself is available now. Orbital projection, density, spectral intervals and motion arithmetic need caller-supplied, selection-bound metadata. Bulk transport and electron dynamics are scoped unsupported: this chooser supplies no solver, mesh, occupations, or transport result.

The retained candidate rows expose only exact record identity and filename-index metadata. Archives remain unopened, unstaged and not passed to a solver. Member rights and orbital evidence are unverified; model admission remains zero. No archive acquisition, candidate-ID substitution, formula-based fallback, or remote request occurs. A missing exact ID remains missing even if another record has the same formula.

Input is limited to 4 KiB JSON, depth 6, 80 nodes, and 64-character filters. The agent envelope is limited to 8 KiB and results to 128 KiB. Unknown keys and output IDs are rejected. Cancellation is honored before and after retained catalogue inspection.

No physical, rights, archive, solver, browser, hosted, or production qualification follows from this discovery API.
