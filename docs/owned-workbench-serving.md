# Serve the owned workbench

From the project source directory, use Node 24 to build into a **new** directory.
The builder prints the output directory and the SHA-256 of its manifest.

```powershell
node scripts/build-owned-workbench.mjs ./owned-workbench-build
node scripts/serve-owned-workbench.mjs ./owned-workbench-build <manifest-sha256>
```

Replace `<manifest-sha256>` with the exact value printed by the builder.
The server prints `http://127.0.0.1:4173/crystal-developer/` when ready.
Open that address explicitly. Stop the server with Ctrl+C. The fixed origin
keeps the browser's IndexedDB project store at the same address across restarts.
If the port is occupied, the server fails rather than changing origins.

The server serves only files listed in the pinned build manifest. It checks
each file's size, hash and containment before accepting requests. The current
limit is 256 entries and 64 MiB of file content, with a 256 KiB manifest bound.
The existing loopback policy permits explicit PubChem and COD connections.
Opening the workbench does not acquire data. Source terms and native limits
still apply to any explicit acquisition.

The [hosted static-serving check](https://github.com/wowo515151/crystal-developer/actions/workflows/owned-workbench-serving.yml)
checks the built routes and CLI without launching a browser or requesting
provider data. It does not qualify browser storage, file transfer, deployment,
scientific results or the historical preview acceptance controls.
