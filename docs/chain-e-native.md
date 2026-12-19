# Chain E native geometry slice

`packages/chains/src/chain-e.ts` runs a declared synthetic Cartesian XYZ record through the existing DataViewer geometry inspector and reciprocal-cell-plane calculation using the shared typed executor. The source record retains its lattice, coordinates, explicit periodic axes and units. The projected fractional sites retain a source-index mapping. Periodic wrapping can change displayed fractional coordinates; the original record remains in the execution inputs.

The method requires three explicitly periodic axes, angstrom coordinates, a nonsingular supported cell and primitive Miller indices. Reciprocal vectors use inverse angstroms with no 2π factor. The plane display geometry is derived and is never used as source sites. Unsupported periodicity, units, conventions and typed handoffs reject; failed geometry prevents the dependent plane from running.

Run the focused native checks from the source root with `node --experimental-strip-types --test tests/chain-e-native.test.mjs`. The cubic and orthorhombic fixtures use independently stated analytical values and an absolute tolerance of 1e-12. Native project export/reopen checks content and lineage without rerunning operators or issuing native authority. A content digest does not authenticate a source.

This is a mathematical fixture, not a measured structure, diffraction intensity, material identification or qualification of electronic or transport properties. Browser, SDK and full holistic-chain qualification remain separate.

## Focused inspection view

Run node --experimental-strip-types scripts/serve-chain-e.mjs 0 from the source root and open the loopback URL printed by the server. The view uses the same native chain and project codec. Select a declared cell and primitive Miller indices, run, inspect the source, mapped sites, plane and receipts, then export to the text field or inspect a pasted project. Imported evidence remains unverified. The view keeps results in memory and performs no file transfer.

The server exposes only its fixed first-party module routes. Run node --experimental-strip-types --test tests/chain-e-controller.test.mjs for the focused controller and loopback route checks. The view is a bounded component, with full workbench, SDK and scientific qualification remaining separate.

## Opt-in native SDK and host commands

The candidate R1 profile exposes studies.runChainE and studies.inspectChainEProject. The corresponding host commands are runChainE and inspectChainEProject. The global registry leaves these capabilities unavailable. A run accepts only a declared fixture (cubic or orthorhombic) and three bounded integer millerIndices. It returns native execution evidence and a portable project string. Inspection accepts that string as project and returns integrity-checked, untrusted evidence without executing it. A failed plane is reported in the node status and has no plane artifact.

Run node --experimental-strip-types --test tests/native-chain-e-sdk-agent.test.mjs to check the controlled native bridge and host dispatcher against the direct controller. The check generates genuine first-party validators in an isolated temporary location. Generated defaults and the historical manifest remain unchanged; regeneration and full SDK/compiler qualification remain separate. The test uses a trusted Node VM for the SDK bootstrap and does not qualify guest isolation or browser deployment.

## Verify a selected hosted profile

From the source root, stage the candidate profile and its intended source changes,
then run `node scripts/verify-indexed-source-profile.mjs --profile solver-pipeline/hosted-chain-e-browser/profile.json`.
The command checks only that profile's staged Git blobs and SHA-256 values.
It reads canonical index objects, so working-tree line endings do not affect the
comparison. It does not execute the listed files or validate a hosted run.
