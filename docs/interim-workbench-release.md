# Interim workbench maintenance release

The current software-only R1 maintenance release includes bounded ZIP transport for the existing incomplete, inert research package. Source commit `765bf81c2e8406ff7037990858971f73d276797f` was built once, deployed, and verified by release run `46794377478` as `r1-765bf81c2e84-46794377478-1` at <https://wowo515151.github.io/crystal-developer/>. The [ZIP release receipt](verification/research-package-zip-release-20261202.json) records the source, artifacts, focused checks, deployment results, and limitations. Later documentation commits do not change the immutable deployed source.

## Delivered software scope

JSON export/import remains supported. ZIP export uses bounded stored entries; import reconstructs canonical JSON and passes it through the existing package validator and inert import path. Production R1 verification passed all five package UI checks: import stays inert and creates a separate project, the active project remains unchanged, malformed and tampered files are rejected before native import, exact original ZIP bytes are restored after durable import and reopen, and a sidecar-storage failure leaves the successful import intact with an explicit keep-source warning. The exact 69,718-byte ZIP fixture was preserved byte-for-byte after reopening. The focused codec suite passed 13 fixtures with zero type diagnostics.

The package remains incomplete: unavailable dependencies, unresolved rights, and replay requirements stay explicit; `replayPerformed` is false and scientific qualification remains `not-assessed`. Zero real models are admitted. ZIP transport does not establish dependency completeness, exact-version replay, legal permission, scientific qualification, or acceptance of CD-074 through CD-076. Emitted SBOM and notice inventories record 119 and 92 components respectively; these counts are metadata, not legal approval.

The R1 release built 458 published files (27,923,200 bytes). Fifteen public R1 checks passed. The deployed readiness matrix passed on Chromium, Firefox, and WebKit across Monaco, standalone, and headless modes. These hosted-browser results do not establish branded desktop-browser or physical mobile-device performance.

## Historical release and verification

The prior software-only R1 release is historical, not the current deployment: run `46782245393` built source `2339af0453498b0be9d1f0b11771d14a36718682` as `r1-2339af045349-46782245393-1`. Its [historical release receipt](verification/interim-workbench-release-20261202.json) remains unchanged and records that release's evidence and limits. The separate development UI verification run `46793734343` used source `2e698b5ca6f7331de64f7698b58a1b651f8fc9ef`; the final codec integrity run `46794246610` and deployed release used source `765bf81c2e8406ff7037990858971f73d276797f`. Run `46793715415` preserved the initial fixture failure history (9 passed, 4 failed); the correction changed only two added fixture entry kinds/paths to `evidence`, retaining the cases and unchanged validator.

The earlier scalar integrator candidate failed all four thermal comparisons at unchanged criteria; production Solar was not changed. Model qualification and the assigned model-library browser repair remain subject to their separate evidence and review.

The original campaign baseline remains 60 of 95 tasks accepted, with zero admitted real models. This maintenance release is not final project completion, a complete research package, exact replay, domain qualification, or completion of the original campaigns.
