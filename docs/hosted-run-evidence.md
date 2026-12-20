# Hosted run evidence

`scripts/capture-hosted-run.py` retains official GitHub run metadata and log ZIP
bytes for the fixed CrystalDeveloper repository. Capture requires an exact run,
source commit, probe and marker prefix. Use the existing native authorization
flow for the GitHub read. It creates a new directory and records retrieval times
after each successful read. It does not run or retry a workflow.

```sh
python scripts/capture-hosted-run.py capture "$NEW_DIRECTORY" \
  --run "$RUN_ID" --source "$SOURCE_SHA" --probe "$PROBE_ID" --prefix "$MARKER_PREFIX"
python scripts/capture-hosted-run.py normalize "$NEW_DIRECTORY" \
  --run "$RUN_ID" --source "$SOURCE_SHA" --probe "$PROBE_ID" --prefix "$MARKER_PREFIX"
```

`normalize` is offline. It reads the retained bytes, checks run and result
identities, and writes a new `normalized` directory. Equal aggregate and step
copies of a marker are accepted. Conflicting copies or repeated markers in one
entry are rejected. The receipt binds the original ZIP, metadata and each log
entry. Capture failures leave existing bytes in place. Inspect those bytes and
their timestamps before deciding what any later operation requires. Do not
overwrite an existing capture or infer a successful result from a failed run.
