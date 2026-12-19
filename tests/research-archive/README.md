# Research archive browser check

From the source repository, run `node scripts/check-research-archive-browser.mjs`.
Open the printed loopback URL, select **Prepare**, then **Reload**, then **Verify**.
The result reports source and served hashes, the random test database prefix, and
whether exact bytes and integrity checks survived the reload.

The probe uses fresh, randomly named artifact and package databases. It never
opens the workbench's default databases or deletes storage. Stop the server
with Ctrl+C after the check. The synthetic test databases remain in the browser
profile. The server serves a fixed first-party allowlist and genuine isolated
native validator output. TypeScript syntax stripping does not establish
semantic typechecking. This check covers browser IndexedDB storage and integrity,
not the complete workbench, compiler, guest runtime, or scientific validity.

The **Check concurrent archive writes** action uses a separate fresh database
and two connections. It checks identical and conflicting inserts, the 32-record
limit, and the exact bytes of every retained record. It does not fill browser
storage quota or delete records.
