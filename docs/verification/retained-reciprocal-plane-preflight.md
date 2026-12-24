# Retained reciprocal-plane source preflight

Run the read-only committed-object check before hosted qualification:

```powershell
node scripts/preflight-retained-reciprocal-plane.mjs . <full-lowercase-40-character-commit>
```

It checks the workflow's runtime-graph and runner SHA-256 pins, every declared graph member, the single case root, and the SDK, headless, and data correspondence consumer edges. It reads Git objects with replacement objects and lazy fetching disabled. It reports bounded pin mismatch details, including whether line-ending normalization alone explains a mismatch. Exit code 2 means a mismatch needs review; malformed identity or inventory fails closed.

The runner records each completed step in order and compares that sequence to the
profile. Check the exact sequence even when every file hash matches. Revision
`3a29a959` declared four of five steps. Revision `0d744053` declared all five but
placed the first one last. Both must stop before dispatch. Revision `8c8365a3`
corrected the sequence. Resolve these abbreviations to full commits before use.

Check every graph path against the native retrieval step as well. Revision
`dc20986a` had a correct case sequence and matching digests, yet included the
workbench HTML entry. That file belongs in the browser manifest. The native
workflow accepts only its own listed roots and source or JSON suffixes.
If the workflow rule changes, review its consumer before updating this check.

The inventory check recognizes the reviewed literal step calls. Treat a change to
how steps are generated, collected or compared as a reason to review the reader.
This static check cannot prove which branches will run. It does not check out or
execute target sources, run a solver or browser, or dispatch a hosted workflow.
