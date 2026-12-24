# Retained reciprocal-plane source preflight

Run the read-only committed-object check before hosted qualification:

```powershell
node scripts/preflight-retained-reciprocal-plane.mjs . <full-lowercase-40-character-commit>
```

It checks the workflow's runtime-graph and runner SHA-256 pins, every declared graph member, the single case root, and the SDK, headless, and data correspondence consumer edges. It reads Git objects with replacement objects and lazy fetching disabled. It reports bounded pin mismatch details, including whether line-ending normalization alone explains a mismatch. Exit code 2 means a mismatch needs review; malformed identity or inventory fails closed.

This is static provenance evidence only. It does not check out or execute project sources, run a solver or browser, or dispatch a hosted workflow.
