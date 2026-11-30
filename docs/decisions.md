# Implementation decisions

- The current implementation request supersedes draft prose describing the
  earlier specification-only task. The original draft is preserved separately.
- Use npm 11.19.1 bundled with Node 24.22.3 in hosted jobs; no separate mutable
  package-manager bootstrap.
- Pin the browser-compatible JavaScript TypeScript 5.9.3 candidate with Monaco
  0.58.0. Monaco build metadata alone does not prove its distributed compiler:
  CD-006 must inspect the actual Worker version and compare diagnostics/emission.
- Keep install hooks disabled for initial lock generation and acquisition.
  Explicit setup/build/imports still execute code and require hosted authority.
- Initial workflows use manual dispatch only. Source publication does not
  imply that workflows were executed or acceptance passed.
- No public first-party runtime exists yet; dependency selection is a candidate
  for the integration probe and may be refined based on observed evidence.

- Lock candidate review replaces the QuickJS umbrella with core plus exactly one release-sync WASM variant. Add the required science/view/contract foundations to the initial hosted acquisition to expose integration failures early. Candidate1 run46528899241 remains retained but its lock is not adopted. No dependency execution was performed on the workstation.
- Initial candidate inventory includes MPL-2.0 Lightning CSS as a build-only Vite tool. It is not permission to ship MPL runtime code; actual production inventory and license notices remain release gates. DOMPurify offers Apache-2.0 as a dual-license option, while pako requires both MIT and Zlib notices.
