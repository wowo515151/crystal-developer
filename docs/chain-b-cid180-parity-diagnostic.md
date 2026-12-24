# CID 180 cross-runtime diagnostic

The retained hosted observation in `.runtime/luna-chain-b-sdk-evidence-20261223/hosted.json` (run 51297351215) binds the same capture and graph, MMFF94 parameters and selected seed 1. The ensemble and candidate hashes differ. These hashes identify the complete canonical values, including unrounded numeric readbacks, atom mappings, preparation receipts and per-attempt candidate hashes. The retained observation does not contain the values needed to isolate the difference.

## Source-trace result

Static inspection of the retained profile and first-party source narrows the cause but does not identify it. Both the browser worker and the Node native worker load the same `packages/chains/src/chain-b-study` host and `chain-b-captured-source` adapter. The profile pins the same OpenChemLib JS 9.26.0 module and resources, and the observation binds the same capture, graph, MMFF94 options and seed. Therefore no recorded input, declared method, or pinned OpenChemLib version mismatch explains the hashes. The browser runs that shared implementation in a browser Worker; the native path runs it in a Node worker thread. The receipt does not bind or compare the JavaScript engine/runtime build, and it contains no coordinate, energy, atom-index-map, preparation, or per-seed candidate values. A host-runtime numerical difference, an unrecorded preparation detail, or another artifact-field difference remains possible; none is established.

The ensemble digest is over the canonical full output value. Each successful candidate digest is separately computed from capture, mol-block, graph, method, frame, engine label, parameters and the full attempt with its digest omitted. Thus equal seed and selection do not imply equal candidate content. Do not treat these digest mismatches as proof of a numerical difference; compare the underlying validated fields before assigning a cause.

## One bounded comparison

Use the existing supported workbench worker and native SDK bridge on GitHub only, with the same captured CID 180 request, pinned OpenChemLib 9.26.0 module and resources, MMFF94, 1000 iterations and two seeds. Obtain fresh native clearance for the exact reviewed workflow, source closure and provider access before dispatch. No local solver execution or provider-body retention is needed.

Compare validated ensemble values by seed. Check capture, mol-block and graph hashes, method, frame, engine, parameters, units, status, selection and preparation/source index maps exactly. Compare canonical values with the existing sorted-key serializer and identify the first differing field group. Check initial and final coordinates in source-index order and initial, minimized and recheck energies both exactly and with absolute tolerance 1e-8 in angstrom and kcal/mol respectively. This tolerance is diagnostic only, not a scientific equivalence criterion. Report nonfinite values or shape mismatches as failures. Compare candidate hashes separately after excluding the digest field from the compared attempt. Do not round or change production artifacts.

Return only bounded fixed-code field-group outcomes, counts and maximum absolute differences, with the two artifact hashes and selected seeds. Do not emit coordinates, raw provider bodies or unrestricted errors. Distinguish exact equality, numeric-only differences within tolerance, differences beyond tolerance, and structural differences. Direct coordinate comparison does not establish rotational equivalence or chemical identity. Stop after one run and retain the existing unqualified status unless independent scientific evidence supports qualification.

## Execution record

The diagnostic has not produced a field comparison. Run [51329993516](https://github.com/wowo515151/crystal-developer/actions/runs/51329993516) stopped during closure verification because the profile omitted `gpujs-matmul-worker.js`. Run [51330460217](https://github.com/wowo515151/crystal-developer/actions/runs/51330460217) stopped at the runner SHA guard because the workflow retained the old runner hash. Run [51330821244](https://github.com/wowo515151/crystal-developer/actions/runs/51330821244) stopped in the retrieval step with `EXPECTED_SHA=4b706a3b`, an abbreviated SHA. No solver ran in these attempts. The final run's committed SHA was `4b706a3b6a8f17408496e8fab6feaf179c5111ed`.

Before any separately authorized future dispatch, derive the full SHA using `git rev-parse HEAD`, require exactly 40 lowercase hex characters, and verify the selected remote ref and workflow profile and runner hashes against the corresponding committed blobs. Pass that exact value to the dispatch input. Check the profile against every manifest input class, including browser workers. No further dispatch was performed in this slice. Cross-runtime parity and the cause of the original hash mismatch remain unresolved.

## Field diagnostic on the refreshed closure

At `429c94eaef6bcf5a8689000bcb397f09137a3ba1`, the inert preflight passed 410 profile members and 366 workbench inputs. The profile SHA-256 was `01d5f199e0d6e6a53f7da9142d69ebd94cd774dba84a8bbae980597b70173d24` and runner SHA-256 was `1e6eb34a96673b8b6b3f560c7a268cc73f041f17ae72a6f56d8d45ad6acc989c`. The live main ref matched the full dispatch SHA. [Run 51335886955](https://github.com/wowo515151/crystal-developer/actions/runs/51335886955) passed retrieval, closure verification and cleanup controls, then failed with `FIXTURE_SDK_AGENT`. No field comparison returned. Solver execution is unknown from the retained outcome.

The fixture currently uses `SDK_AGENT` across save, export, bridge response and comparison checks. If a future diagnostic is eligible, assign separate fixed codes to save completion, project export, bridge transport, HTTP response and comparison validation. Emit only these codes and bounded comparison metadata. The existing phase cannot identify the failing operation or explain the original hash mismatch. Do not infer parity or change the predeclared tolerance. The terminal run is preserved in `docs/verification/cid180-field-diagnostic-20261223.json`.


## Redacted phase attempt

The [terminal receipt](verification/cid180-field-phases-20261223.json) binds
`1e0b325f` to [run 51424066376](https://github.com/wowo515151/crystal-developer/actions/runs/51424066376).
Retrieval, the 429-member source closure and cleanup controls passed. Exercise
failed with `BOOTSTRAP`, and no field comparison returned. That label includes
unclassified runner errors. Static review found no concrete new setup defect.
The internal cause and solver execution remain unknown. The separate fixed
save, export, transport, response and comparison labels were not observed.
No additional dispatch is authorized by this result.
