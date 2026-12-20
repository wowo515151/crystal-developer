# Chain B public neighbour source-index contract

The versioned fixed-coordinate method `openchemlib-9.26.0-neighbour-prepared-mmff94@2` uses the public neighbour helper before constructing the unchanged MMFF94 field. It validates indexed atom identity, bonds and coordinates on each side and binds the source-to-current, current-to-prepared and composed source-to-prepared maps. The older @1 method and its portable format remain distinct.

The hosted source-index cohort ran at 6843a23126709bfe7a70bfd458ae319c40c8657b, run 50676811372. The original controls failed for both fixtures. The prepared water energies were both 0.024444541227552744 and the methanol energies were both 2.284911335615643. The unchanged absolute energy threshold was 1e-8 and the coordinate tolerance 1e-4 in inherited conventions. Inert inspection, cross-version rejection and tamper rejection passed.

The declared methanol source permutation [1,2,0,3,4,5] and inverse [2,0,1,3,4,5] were composed with the observed public prepared mapping. Original indexed graph and coordinate checks passed. This establishes the declared reindexing case, not general parser-map direction or a non-involutive hydrogen permutation.

The first dispatch 50676682005 failed before retrieval or execution because main advanced after the expected SHA was selected. The corrected dispatch retained the exact source guard and used the same reviewed B closure. The pinned OCL 9.26.0 archive and member identities remain unchanged.

No private field positions or types were observed. Source-to-distribution correspondence, independent physical accuracy and units remain unproven. Full source-to-conformer B still needs version-bound graph/SMILES serialization, round-trip identity and generated candidate/energy mapping. No minimization, new solver, fallback or production admission is supplied by this cohort.
