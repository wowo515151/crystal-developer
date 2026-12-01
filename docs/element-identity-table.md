# Element identity table (owner-verification draft)

This proposed `FeatureTable` is a dimensionless identity-coordinate construction. Its 13 fields, in order, are `indicator:N`, `indicator:O`, `indicator:S`, `indicator:Se`, `indicator:Te`, `indicator:Al`, `indicator:Si`, `indicator:Mg`, `indicator:Ca`, `indicator:Zn`, `indicator:Ga`, `indicator:In`, and `indicator:Sn`. The rows use the same element order. Each row has a 1 in its matching field and 0 in the other 12 fields.

The table follows the existing `FeatureTable` shape: `schemaVersion`, `id`, `version`, `rightsSHA256`, `fields`, and `elements`. Its attribution and derivation statement is in [`element-identity-rights.txt`](../model-pipeline/element-identity-rights.txt), and its SHA-256 is bound in [`element-identity-table.json`](../model-pipeline/element-identity-table.json). The owner must approve the exact table hash through the existing authority before the table is used.

With the existing feature transforms, 13 `element_mean` fields return the atom fraction of each listed element, and 13 `element_max` fields return whether each listed element is present. Together they yield 26 fraction/presence coordinates. This uses existing feature semantics; it adds no feature method or API.

These identity coordinates are not atomic-property measurements, valence, radius, mass, oxidation state, model weights, or acquired source data. The construction makes no scientific-admission, cohort, fit, applicability, or accuracy claim.
