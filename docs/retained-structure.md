# Retained periodic structure inspection

The opt-in native SDK exports `inspectRetainedStructure` from
`packages/sdk/src/retained-structure-native.mjs`. Use `{operation:'list'}` to
list identities in the fixed published real pack, then
`{operation:'inspect',structureId}` to inspect one retained structure.
The serialized agent accepts protocol version 1, method
`catalogue.structure`, a request ID and one such argument.

The fixed host opens the existing hash-pinned catalogue through the native
registry. It reads only manifest-listed local resources, with the pack loader
checking their identities and source links. It accepts no URLs, registry,
coordinates or property claims from callers. A successful inspection returns
the source structure, its canonical SHA-256, linked phase and composition,
pack identity and documentary limitations. The original site occupancies,
fractional coordinates, lattice and periodic flags remain intact. These are
first-principles source records. Experimental phase equivalence, measured
specimen properties and product qualification remain unestablished.

The JARVIS-DFT records are attributed through the returned source provenance
and the pack manifest, including CC BY 4.0 and its license URL. The source
snapshot and normalization remain identified in the pack. No new provider
retrieval or solver qualification is performed by inspection.
