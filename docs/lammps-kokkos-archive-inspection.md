# LAMMPS KOKKOS archive inventory

The [bounded hosted inspection](https://github.com/wowo515151/crystal-developer/actions/runs/50721029605)
at `a0b2a1bb29052decb493f879e90d3ca615365e0b` read the pinned
`lammps.js` 1.6.2 archive in memory. It verified the declared SHA-512
integrity and recorded archive SHA-256
`ca5a568fdb002ec0351e7da428aa7a1c2f10904553a9c4680c7006f02076d8ba`.
The archive contained 26,276,456 compressed bytes, 119,865,856 expanded
bytes and 32 members. It included `package/dist/cpp/lammps-kokkos.js`
(30,181,099 bytes, SHA-256
`df63a3f3c007f18ba8cdd49f4cd45f212cc286b67ddd4fd03fa8ba2d29d8a86c`)
and a worker entry. No separate KOKKOS WASM member was identified.
The bounded scanner left import expressions unclassified. The package
declares MIT while its LICENSE contained GPL-2 indicators, requiring
component-specific review before reuse.

This is archive inventory evidence. It does not establish build correspondence,
thread count, browser execution, licensing of every component, or solver
qualification. No archive member was executed or retained as a local source.
The earlier [failed preflight](https://github.com/wowo515151/crystal-developer/actions/runs/50720744168)
stopped at a profile hash mismatch before archive retrieval. The corrected
workflow uses the canonical Git blob identity.

## Bootstrap and notice inspection

The [single inert bootstrap pass](https://github.com/wowo515151/crystal-developer/actions/runs/50723604191)
at `95a58fee4f84050f11a7f197f94d8a9354d03044` verified the same archive
identity. No separate WASM member appeared in the 32-member inventory. The
KOKKOS JavaScript contains `wasmBinary`, `locateFile`, WASM filename,
shared-memory and worker markers. The lexical scan found no recognized
base64 WASM magic or WASM data URI. These markers do not establish how
the binary is loaded. Literal Node built-in references were present alongside
web-environment markers; their conditional execution was not established.
The wrapper's inspected relative imports named present archive members.

The package declares MIT and the archive LICENSE contains GPL-2 indicators.
The inspected JavaScript header windows did not resolve component licensing.
The exact browser bootstrap and component-specific rights remain unqualified.
The provider is parked pending that evidence. No custom build, foreign-code
execution, browser threading test or redistribution was performed.
