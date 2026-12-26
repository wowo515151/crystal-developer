# Check a supplied molecular level table

The [native reader](../packages/sdk/src/molecular-levels-native.mjs) accepts one selected
authored or retained record and one report. See the [types](../packages/sdk/src/molecular-levels-native.d.mts)
and [synthetic wire examples](../tests/molecular-levels.test.mjs). The serialized method
`orbitals.levels.inspect` uses protocol version 1 and one argument through
`dispatchMolecularLevelsAgent` in `packages/sdk/src/molecular-levels-agent.mjs`.

1. Supply the independent selection from the record chooser. Preserve atom order, positions,
   coordinate units, charge, multiplicity, method, basis, runtime identity, record ID and digest.
   For a valence calculation specify the number of excluded closed-core electrons explicitly.
   All-electron scope requires zero. Use the original calculation selection in
   `report.selection`. A coordinate edit, order change or metadata difference rejects the pair.
2. Use one molecular energy table per report. Declare the coverage and independently specify
   the energy unit and reference. Use null for an unknown unit, reference, occupation vector or
   individual missing occupation. Supply the spin label and capacity explicitly. Use two for
   paired spatial levels or one for each separately labelled alpha or beta channel.
3. Inspect the original ordered rows and every reason. Only a complete, count-consistent
   paired singlet with integral, unambiguous extrema and labelled energies can identify a
   frontier pair. Indices are zero-based inside the supplied channel. Exact ties are ambiguous.
   The inspector applies no implicit energy tolerance, shifting, conversion, normalization,
   spin averaging or cross-record comparison.

This SDK reads normalized supplied metadata. The [NOMAD reader](../dataviewer/clients/nomad-molecular-levels.mjs)
retains source spins and occupations by wavevector. Select one justified molecular table and
keep that record identity separate. The [Gaussian reader](../dataviewer/orbitals/gaussian-output.mjs)
exposes printed occupancy markers. A marker alone cannot establish numeric occupations.
The current OCC GFN2-xTB route reports total and dispersion energies only. Neither quantity
supplies a level vector. This path does not accept raw provider archives or issue an execution,
rights, field-grid, transport, optical-gap or scientific qualification decision.

The caller supplies provenance assertions. Matching snapshots and computed JSON digests check
agreement only. The original bytes, origin and permissions still require separate verification.
Maximum bounds are 512 atoms and 4096 levels per channel within the existing JSON profile.
