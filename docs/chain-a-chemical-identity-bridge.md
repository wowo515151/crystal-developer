# Chain A chemical identity bridge — review specification

**Status: unavailable.** This is an inert interface proposal and acceptance plan. No SDF-to-molecule or SMILES conversion is implemented or qualified here. Chain A's finite-point projection retains coordinates and labels; it does not establish bonds or chemical identity.

## Evidence boundary

At source commit `a602b8f356029bf083d3b617bd43346fa1b6828b`, the existing first-party OpenChemLib adapter accepts SMILES. Its ensemble core uses `Molecule.fromSmiles`, conformer generation and MMFF94 minimization. The fixed-coordinate reference worker constructs a declared O/H/H graph and reads back coordinates. Neither source establishes an SDF parser, graph-to-SMILES serialization, or a retained source-to-toolkit atom map with explicit hydrogen, charge and stereo preservation.

The isolated lock at [solver-pipeline/occ-runtime/package-lock.json](../solver-pipeline/occ-runtime/package-lock.json) pins OpenChemLib 9.26.0. A lock pin does not establish API behavior or execution permission. The declared local solver asset and typings are absent from this source tree. The original source-only review did not acquire or execute the toolkit.

Relevant source evidence

| Source | Git blob at the reviewed commit |
| --- | --- |
| [Existing adapter](../dataviewer/solvers/adapters/openchemlib-adapter.mjs) | `74709ca915a8b617d0894ef41d662f61a3997668` |
| [Ensemble core](../dataviewer/solvers/adapters/openchemlib-ensemble-core.mjs) | `024375525e1a8ca88f78b0f1fcf0bd93c511ead5` |
| [Fixed-coordinate worker](../solver-pipeline/ocl-coordinate-reference/worker.mjs) | `afe916568f1438cc5a000f8447b6ebf8b90bf427` |
| [Chain A capture](../packages/chains/src/chain-a-study.ts) | `145658048d0d0a86997cdf505a152dea8dfc1822` |

## Hosted identity observation, December 19, 2026

The [GitHub-only probe](https://github.com/wowo515151/crystal-developer/actions/runs/50544376541) at commit `112835356b1a930cdcc1c1af4300724a33352201` observed `Molecule.fromMolfileWithAtomMap` in OpenChemLib 9.26.0. The workflow succeeded in recording an **unavailable** scientific result. For the two authored explicit-H water and methanol fixtures, the stated bijection, element, bond, neutral and fixture parity checks passed. Both coordinate checks failed at the predeclared 0.0001 tolerance. Readback coordinates were not retained, so the cause is unknown.

The observed maps were self-inverse and could not establish mapping direction. The probe did not establish SMILES serialization or graph roundtrip, general stereo preservation, a production bridge, physical accuracy or quantum handoff. The bridge remains unavailable.

## Parser-frame diagnostic, December 19, 2026 ABT (December 20 UTC)

The [version-bound parser source](https://github.com/cheminfo/openchemlib-js/blob/a365da1d195d55cc942d40561be179ddb6301efb/src/com/actelion/research/gwt/chemlib/com/actelion/research/chem/MolfileParser.java#L303-L308) stores V2000 coordinates in the internal frame `(x,-y,-z)`. The [hydrogen-map source](https://github.com/cheminfo/openchemlib-js/blob/a365da1d195d55cc942d40561be179ddb6301efb/src/com/actelion/research/gwt/chemlib/com/actelion/research/chem/ExtendedMolecule.java#L3842-L3885) documents current-to-new indices for hydrogen handling. This source review does not independently prove reproducible correspondence to the published npm artifact.

The [bounded hosted diagnostic](https://github.com/wowo515151/crystal-developer/actions/runs/50567532630) at `a6f88789905c3584891c62d50d2e139dbdb0fbcb` recorded both synthetic V2000 fixtures with the expected graph checks and parser-frame coordinates at the unchanged `0.0001` tolerance. Raw source-frame comparisons remained false. Per-atom readbacks were retained in the run log. The earlier run lacked readbacks, so its complete cause cannot be established retrospectively. Two preceding diagnostic revisions failed on authored fixture guards before producing a complete result.

The result covers these fixtures and this explicit frame convention only. It grants no production identity, stereo roundtrip, SMILES serialization, source-rights or quantum bridge admission. The bridge remains unavailable.

## Proposed inert interface

The first review domain is limited to a single connected, neutral, fully explicit-H, non-isotopic, non-radical, non-stereochemical water or methanol graph. Require the corresponding explicit single bonds and 3D coordinates in one V2000 record. Unknown or unsupported chemistry is withheld. Do not infer missing bonds or hydrogens from distances or formula.

| Record | Required retained evidence |
| --- | --- |
| Source | Original client-returned SDF text and UTF-8 SHA-256, CID, source and retrieval URLs, retrieval time, provider dimensionality, CID check and rights notice. Keep the original private under its source terms. |
| Graph | Source-indexed atoms with element, isotope, explicit hydrogen identity, formal charge, radical and stereo fields; source-indexed bond endpoints, order and stereo; fragment membership and source coordinate frame/units. Preserve unsupported or unknown source fields as a reason to withhold. |
| Mapping | Toolkit/version and conversion method, explicit source-to-toolkit index bijection, graph and mapping digests, and round-trip comparison of atom/bond/charge/stereo/fragment identity. Symmetry or reordering must not silently lose source coordinate identity. |
| Representation | Serialized SMILES plus its serialization convention and mapping evidence. SMILES or formula equality alone cannot establish the source binding. Keep the source conformer and atom-indexed coordinates separate. |
| Transformation | Any implicit-H addition, generated conformer or minimization gets a distinct identity, method, parameters, parent mapping and output hash. None is a repair of the acquired record. |

The outcome is either a verified mapping with the retained evidence above or an explicit unavailable/unsupported result with the source identity and reason. This proposal grants no native authority to imported evidence. No quantum handoff is eligible until state, domain, precision and mapping are independently established.

## Finite acceptance plan

1. Establish the pinned toolkit's documented SDF parsing and serialization APIs, explicit-H/charge/stereo behavior and index mapping from authorized local evidence. If any necessary semantics remain uncertain, keep the bridge unavailable.
2. On the authorized hosted path, use authored synthetic water and methanol records with reordered atoms and distinct coordinates. Verify the source bytes/hash, graph, one-to-one index mapping, round-trip identity and unchanged source conformer independently. Record toolkit version and method.
3. Withhold mismatched CID or hash, missing bonds or H, charge, isotope, stereo, disconnected fragments, ambiguous mapping and unsupported records. Verify no generated conformer or minimization is represented as acquired data.
4. Verify inert project export/reopen preserves the source and mapping evidence without acquiring execution authority. Keep original source rights and unknowns visible.

The bounded hosted observation covers only part of this plan. Full acceptance remains unqualified and requires separate authorized evidence. It does not establish physical accuracy or a production-ready molecular bridge.
