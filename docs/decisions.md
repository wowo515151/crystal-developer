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
