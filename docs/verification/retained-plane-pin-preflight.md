# Retained plane pin preflight

Run from the repository root with a full commit SHA:

```powershell
node scripts/preflight-retained-plane-pins.mjs . <40-character-commit-sha>
```

The read-only preflight inspects committed Git objects with `git ls-tree` and `git --no-lazy-fetch cat-file --batch`. It does not read the worktree, execute the workbench, invoke a solver or browser, update pins, or dispatch a workflow. It verifies the retained-plane workflow's fixed sparse allowlist, the full `scripts/owned-workbench-manifest.json` bytes and every declared member hash, and reports overlap drift for three campaign profiles. Malformed or abbreviated commit identities, duplicate member paths, missing/nonregular tracked paths, malformed pins and stale manifest member definitions are held visibly.

Campaign profiles retain their own historical `sourceBase`; `changedAgainstRequestedCommit` is informational overlap drift, not a request to refresh those independently scoped profiles. Review the reported path examples before deciding whether a profile's own scope needs a separate update.

Recorded metadata-only results:

| Commit | Result | Manifest SHA-256 | Bytes | Members | Stale member definitions |
| --- | --- | --- | ---: | ---: | ---: |
| `d517c28563d783cdba853658e5bcd4db1a496246` | `HELD_STALE_MANIFEST_MEMBER` | `2fbfc7081bfb8f2cf29b527ef4c8f402232087de4b3d62cbd28429da24fd9b92` | 63,963 | 390 | 2 |
| `f3fe4bbceb003020946dfa0b24505ddf86449ead` | `PASS` | `85ba1acade6e22c0a99af3926c74fc4ed952b9606ded9886cdc3787b32e88211` | 63,963 | 390 | 0 |
| `9354a9defc597174c4ed7a1375725a930d82eb22` | `PASS` | `99e3f3e05c21616155987b76f87e8bf0edf296984df1597ae3d62c57102501bb` | 63,963 | 390 | 0 |

At `d517c285…`, the stale definitions were `apps/web/owned-workbench/retained-plane-view.mjs` and `apps/web/owned-workbench/index.html`. At the accepted head, the three campaign profile overlap drift counts are 52, 52 and 4 respectively. These are historical profile differences and remain separate from the passing owned-workbench manifest closure.

This preflight establishes static committed-byte integrity only. It does not establish browser behavior, workflow success, scientific validity, third-party rights, or solver qualification.
