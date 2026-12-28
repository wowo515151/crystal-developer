# Retained electronic output chooser

The SDK and serialized agent expose the same read-only chooser. It accepts either `record-first` or `method-first`, an output ID, an exact retained `structureId` or `null`, and the existing bounded text/formula/availability filter scope. `method-first` currently offers only the retained index identity `JARVIS-WTB 3D v1` and its three exact filename matches. `record-first` can list all 28 retained structures. Formula is a display and filter field; callers must keep and submit the exact `structureId` for any later source-bound check.

```js
import { inspectRetainedElectronicChooser } from '../packages/sdk/src/retained-electronic-chooser-native.mjs';

const result = await inspectRetainedElectronicChooser({
  mode: 'method-first',
  output: 'orbital',
  structureId: null,
  scope: { text: '', formula: '', availability: 'all' }
});
```

Choose `catalogue`, `orbital`, `density`, `spectrum`, `motion`, `transport` or
`dynamics`. Three additional outputs inspect supplied declarations through
`orbital-coverage`, `subspace-review` and `transport-review`. The last of these
compares mesh metadata. It cannot produce a bulk transport calculation.

With `scope.text` set to `only: Ti O`, compare JVASP-5 with JVASP-104 in
record-first mode. Only JVASP-5 has an indexed file. In method-first mode
its row remains available while an explicit selection of JVASP-104 reports
`method-not-listed-for-exact-record`. Surrounding whitespace is ignored.

Expand the directory status in the workbench or inspect `candidate.evidence`
and `candidate.article` in the response. The [silicon directory check](https://github.com/wowo515151/crystal-developer/actions/runs/51565338883)
stopped at a storage redirect. This outcome applies only to file 23102750.
The C and TiO2 directories are uninspected. The [article metadata](https://github.com/wowo515151/crystal-developer/actions/runs/51563436493)
contains a registry declaration and missing Figshare licence fields. Unknown
calculation, site mapping, basis and spin values remain null. A null candidate
means the retained index has no exact filename for that structure.

For a serialized agent, send protocol version 1, method `catalogue.electronic-chooser`, one argument with the same object, and a bounded request ID. The method and record modes are offered controls; they are not caller evidence. `selection.firstMissing` gives the first observable prerequisite for the requested output and exact-selection state. The visible chooser scope text includes that explanation; `controls.callerProof` retains its existing status values. Record-first accepts caller-supplied, exact-record-bound inputs even when the filename index has no candidate. A filename candidate reports only an indexed byte count: archive bytes are unverified, and member rights and reuse terms remain independently unverified. The chooser does not authorize archive access.

Each output returns a stable route ID, human label, units or an explicit unknown, and one of `available-now`, `needs-supplied-metadata`, or `scoped-unsupported`. Discovery itself is available now. Orbital projection, density, spectral intervals and motion arithmetic need caller-supplied, selection-bound metadata. Bulk transport and electron dynamics are scoped unsupported: this chooser supplies no solver, mesh, occupations, or transport result.

The retained candidate rows expose only exact record identity and filename-index metadata. Archives remain unopened, unstaged and not passed to a solver. Member rights and orbital evidence are unverified; model admission remains zero. No archive acquisition, candidate-ID substitution, formula-based fallback, or remote request occurs. A missing exact ID remains missing even if another record has the same formula.

For aggregate support, run `node scripts/generate-retained-electronic-discovery-cohort.mjs --support-counts`. This mode uses the same retained report and emits only a fixed set of non-negative safe-integer counts: retained records, distinct structures, the two cohort sizes, interface invocations, withheld candidates, calculation-bound products, model admissions, opened archive members and verified reuse rights. It emits no record rows, identities, composition labels, filenames, paths, digests or provider text. The default command keeps its existing detailed report. An unknown option exits with usage only; a support-count failure exits with a fixed generic error and never prints the detailed report.

Input is limited to 4 KiB JSON, depth 6, 80 nodes, and 64-character filters. The agent envelope is limited to 8 KiB and results to 128 KiB. Unknown keys and output IDs are rejected. Cancellation is honored before and after retained catalogue inspection.

No physical, rights, archive, solver, browser, hosted, or production qualification follows from this discovery API.
