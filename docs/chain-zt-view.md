# Synthetic ZT handoff

See [project-text feedback and stale-inspection handling](project-feedback.md) for the shared study views.

The standalone view and owned workbench share `mountSyntheticZT` and
`SyntheticZTController`. Choose the matched reference or a thermal-boundary,
phase or temperature mismatch. The code owns these four fixtures. The panel
does not use the workbench's selected material or phase.

The reference uses synthetic 200 µV/K, 100000 S/m, 500 K and 2 W/(m·K)
inputs and yields nominal dimensionless ZT 1. Mismatches retain unknown
scientific outcomes and their reasons. Uncertainty remains unknown. Fixture
source declarations are unverified and do not establish measured performance.

Export the retained project as JSON or paste it into the view for inspection.
The project codec checks source, input, definition, method and output bindings.
Inspection does not derive ZT, fetch source URLs or issue a native fixture token.
Imported results remain untrusted. Native export requires an issued result.

The [hosted browser cohort](https://github.com/wowo515151/crystal-developer/actions/runs/50562169077)
passed at `d1505a453a72c4422bee2af15fde2129e61ad20a`. Both mounts agreed on
the four synthetic cases and retained their own portable projects. The test
checked altered-binding rejection, imported-authority denial and independent
mount disposal over 250 ms. It does not qualify worker termination, measured
science, devices, SDK behavior or full H6 acceptance.
