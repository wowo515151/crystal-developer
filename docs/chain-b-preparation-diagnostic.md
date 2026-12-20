# Chain B helper preparation diagnostic

The single hosted diagnostic ran at 31e0b5e544937a199c8ad0383863b6e8dd1afba8, run 50675370152. It retained the original fixed-coordinate controls and tested one explicit public neighbour-helper preparation variant on the same water and methanol fixtures. Both original controls failed the same-method absolute 1e-8 comparison. The prepared variant reported water 0.024444541227552744 for both fields and methanol 2.284911335615643 for both fields, within the unchanged threshold. Coordinate checks retained the 1e-4 tolerance and inherited conventions.

The constructed source-to-after maps were [1,0,2] and [3,1,2,0,4,5]. The parsed current-to-new maps were identities. The diagnostic captured molecule snapshots before and after preparation and field construction. These are not readbacks of field-consumed positions or atom types. The observations do not prove the cause of the original discrepancy or correspondence between reviewed upstream source and the staged distribution.

The pinned OpenChemLib 9.26.0 archive and member identities were checked in the hosted job. No minimization, engine patch, fallback or tolerance change was used. The diagnostic does not qualify physical units, the full source-to-conformer composite, or Chain B availability. The original failed run 50569569138 remains separate evidence.
