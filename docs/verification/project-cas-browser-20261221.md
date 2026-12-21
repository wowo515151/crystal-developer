# CD-044 independent IndexedDB project stores

At `17d6392be016aa50a3834e1d9507c885dbf990b4`, GitHub Actions run `50713054744`, job `156487735323`, exercised two independent native IndexedDB backend and project-store instances against one authored project. Competing revision-1 saves produced one commit and one revision conflict. The stale write, conflicting immutable-run replacement, and invalid finalization left the stored bytes unchanged. Repeating the identical finalization was a no-op. Both connections closed and a new connection reopened revision 3 with the same project hash, run hash, and exact source and input snapshots.

The fixed native profile is `solver-pipeline/hosted-project-cas-browser/profile.json`. The cohort used actual stock Chrome IndexedDB with authored data and removed its isolated test database. It does not establish OS durability, physical quota exhaustion, browser UI behavior, production guest execution, or universal replay.
