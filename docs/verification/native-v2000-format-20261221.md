# Reduced V2000 optional fields

[CTfile Formats, BIOVIA Databases 2020](https://discover.3ds.com/sites/default/files/2020-08/biovia_ctfileformats_2020.pdf), chapter 6, pages 41 and 45, describes blank numeric entries as zero and the seven width-three bond fields.

The reduced descriptor validator previously required explicit zero fields and
exactly four bond fields. It now accepts blank optional numeric fields and
seven-field bonds when the additional fields are zero. The original submitted
MOL text remains unchanged. Nonzero charge, isotope, mapping, stereo, topology
and reaction properties remain unsupported. Fixed widths, element and
coordinate bounds, bond identity and explicit 3D checks remain required.

The authored parser-only qualification at
`eeb49cce427847c62be6433102a90de9d6a71702` passed three hosted tests in
[run 50711230034](https://github.com/wowo515151/crystal-developer/actions/runs/50711230034).
It checks equivalent four/seven-field neutral graphs, blank optional fields,
and rejection of unsupported properties and malformed records. It does not
run a solver or test provider data.

The earlier live B records were rejected at the descriptor stage. Their raw
bodies were not retained, so this correction does not establish their exact
failure cause or demonstrate that they would now pass. The closed live series
was not repeated.
