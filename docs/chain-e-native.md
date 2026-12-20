# Chain E native geometry slice

`packages/chains/src/chain-e.ts` runs a declared synthetic Cartesian XYZ record or an explicitly selected retained NOMAD representation through the existing DataViewer geometry inspector and reciprocal-cell-plane calculation using the shared typed executor. The source record retains its lattice, coordinates, explicit periodic axes and units. The projected fractional sites retain a source-index mapping. Periodic wrapping can change displayed fractional coordinates; the original retained representation remains in the execution inputs.

The method requires three explicitly periodic axes, angstrom coordinates, a nonsingular supported cell and primitive Miller indices. Reciprocal vectors use inverse angstroms with no 2Ï€ factor. The plane display geometry is derived and is never used as source sites. Unsupported periodicity, units, conventions and typed handoffs reject; failed geometry prevents the dependent plane from running.

The focused native checks use cubic and orthorhombic fixtures with independently stated analytical values and an absolute tolerance of 1e-12. Solver qualification is performed on the guarded GitHub runner. Native project export/reopen checks content and lineage without rerunning operators or issuing native authority. A content digest does not authenticate a source. The opt-in workbench NOMAD path is described in [the workbench guide](chain-e-workbench.md).

This is a mathematical fixture, not a measured structure, diffraction intensity, material identification or qualification of electronic or transport properties. Browser, SDK and full holistic-chain qualification remain separate.

## Focused inspection view

Run node --experimental-strip-types scripts/serve-chain-e.mjs 0 from the source root and open the loopback URL printed by the server. The view uses the same native chain and project codec. Select a declared cell and primitive Miller indices, run, inspect the source, mapped sites, plane and receipts, then export to the text field or inspect a pasted project. Imported evidence remains unverified. The view keeps results in memory and performs no file transfer.

The server exposes only its fixed first-party module routes. The [stock Chrome DOM cohort](https://github.com/wowo515151/crystal-developer/actions/runs/50547531761) at `486f4a9` exercised both fixtures, rendered source and steps, text export and inert reopening, and a failed zero plane. The qualification fixture is injected in memory. An earlier run stopped before browser launch at source-pin verification and was corrected to use canonical Git bytes. Pixels, accessibility, GPU, deployment and full HS11 remain unqualified.

## Opt-in native SDK and host commands

The candidate R1 profile exposes studies.runChainE and studies.inspectChainEProject. The corresponding host commands are runChainE and inspectChainEProject. The global registry leaves these capabilities unavailable. A run accepts only a declared fixture (cubic or orthorhombic) and three bounded integer millerIndices. It returns native execution evidence and a portable project string. Inspection accepts that string as project and returns integrity-checked, untrusted evidence without executing it. A failed plane is reported in the node status and has no plane artifact.

The [guarded hosted SDK cohort](https://github.com/wowo515151/crystal-developer/actions/runs/50545651173) at `33dc9f9` checks the native bridge and host dispatcher against the direct controller, including inert inspection and rejected requests. It generates first-party validators in an isolated temporary location. Generated defaults and the historical manifest remain unchanged. The trusted Node VM bootstrap does not qualify guest isolation, compiler or full SDK behavior.

## Verify a selected hosted profile

From the source root, stage the candidate profile and its intended source changes,
then run `node scripts/verify-indexed-source-profile.mjs --profile solver-pipeline/hosted-chain-e-browser/profile.json`.
The command checks only that profile's staged Git blobs and SHA-256 values.
It reads canonical index objects, so working-tree line endings do not affect the
comparison. It does not execute the listed files or validate a hosted run.

## Compare retained planes

The standalone view and owned workbench retain up to two native alternatives in
memory. Run a source once, enter a different HKL and choose **Compare entered
HKL**. Comparison uses the first retained source snapshot. A later comparison
replaces the second alternative. The selector shows each source, definition and
input digest, units, outcome, artifact and receipt. Failed planes have no spacing.
Selecting an alternative controls its individual export or workbench save.
Reopened evidence is untrusted and cannot create a native comparison or save.
Cancelling supersedes pending publication and preserves the prior alternatives.

The [guarded stock-Chrome cohort](https://github.com/wowo515151/crystal-developer/actions/runs/50593187438)
at [e0328c6](https://github.com/wowo515151/crystal-developer/commit/e0328c6106212a7adf0ad436e1077eab59e55e27)
checked both views with the declared orthorhombic source. The two HKLs gave
2 Å and 3 Å within 1e-12 Å. Selected exports, workbench saves, a failed zero
plane, immediate cancellation and inert reopen/reexport were checked. The
earlier [50592952484](https://github.com/wowo515151/crystal-developer/actions/runs/50592952484)
stopped before browser launch. The retained log reports CLEANUP_UNCONFIRMED,
which masked the primary error. Source review found missing standalone input
pins; the correction added those pins and preserves the primary error when
cleanup precedes launch. The original error remains unknown. This is authored
geometry evidence without a live provider, physical ranking, worker termination
or full HS qualification.

## New calculation from a retained source

In the owned workbench, inspect saved evidence, select an external E record, then
select, prepare and run its saved definition explicitly. The workbench compares
the new native bindings before publication. Saving records the result and replay
lineage against the current project revision. Inspection and portable reopening
remain untrusted and cannot issue a native input or save authority.

Exact-version recalculation requires the static build identity retained with a
newly issued native result. Older records without that binding remain inspectable
and ineligible for this operation. The identity covers the workbench build inputs
and emitted files, including the builder, Node version and pack declaration.
An unrelated workbench change can therefore deny recalculation. This is build
consistency evidence, with no authentication of origin, browser or OS identity.

The [guarded documented-workbench cohort](https://github.com/wowo515151/crystal-developer/actions/runs/50620501171)
at [16728c1](https://github.com/wowo515151/crystal-developer/commit/16728c123c61aeac66d1bf876db42e7adfa6f473)
used one authored NOMAD response and real IndexedDB page reloads. It checked
legacy denial, same-build native preparation and exact binding comparison,
cancelled publication with prior export retained, atomic lineage save, inert
reopening and contradictory sidecar rejection. No provider request was made on
recalculation. The earlier runs
[50619679766](https://github.com/wowo515151/crystal-developer/actions/runs/50619679766)
and [50620277392](https://github.com/wowo515151/crystal-developer/actions/runs/50620277392)
failed in the fixture. The first timeout did not identify its phase. The second
identified an export-status literal mismatch, corrected in the successful run.
This scope establishes no live rights, physical qualification, worker stop,
OS durability, arbitrary historical build replay or full CD-076/HS completion.
