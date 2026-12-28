# CD-089 supplied-evidence console

The fixed headless console provides one stdin JSON envelope for the existing
first-party SDK and serialized-agent readers. Run `node
apps/headless/commands/cd089-evidence.mjs --help` for local usage,
`--version` for `cd089-evidence-console@1`, and `capabilities` for the literal
method and input-size declaration. `inspect` accepts one protocol-version 1
envelope with exactly `protocolVersion`, `requestId`, `method`, and one-item
`arguments`. Method routing is a closed first-party map; request text cannot
select a file, module, URL, callback, solver, or executor.

Fixed methods are `catalogue.dftb-parameter-preflight`,
`catalogue.dftb-retained-compatibility`,
`catalogue.dftb-retained-compatibility.reduce`,
`studies.inspectWannier90Hr`, and
`catalogue.quantum-espresso-projwfc-printed`. The console calls the same
serialized SDK entry points used by their direct agent paths. DFTB intake
requires caller-supplied records that match the pinned retained cohort and
declared metadata. Its reducer independently recomputes pinned reports for
each submitted surface and checks complete route membership. The supplied
Wannier90 and QE readers retain source/binding pins and their existing bounded
grammar. The evidence stays untrusted; rights, scientific qualification and
solver availability remain false.

The console caps stdin at 17 MiB and applies narrower per-method limits from
its capability declaration. DFTB methods cap envelopes at 1 MiB, the QE path at
9 MiB, and the Wannier90 path at 17 MiB. `SIGINT` and `SIGTERM` abort the
in-flight read/inspection. Invalid command names, extra envelope keys,
oversized input, and unknown methods fail with bounded generic errors. Input
and output evidence bodies are not copied into diagnostics or logs.

Example discovery and a permitted route shape:

```powershell
node apps/headless/commands/cd089-evidence.mjs capabilities
Get-Content -Raw .\request.json | node apps/headless/commands/cd089-evidence.mjs inspect
```

`request.json` must be assembled from the reviewed pinned cohort or the
operator's supplied and authorized source evidence. No private material file,
source text or selection is included in this guide. These local read-only
paths do not run DFTB, QE, Wannier interpolation, a solver, or a hosted action.
