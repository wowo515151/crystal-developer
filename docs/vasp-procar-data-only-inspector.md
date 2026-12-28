# VASP PROCAR data-only inspection

`inspectVaspProcar` parses a caller-supplied raw VASP PROCAR byte array and reports one selected printed channel from a complete nonmagnetic or collinear table. It does not run VASP or reconstruct a wavefunction. The result is a read-only source observation, not scientific validation, source authentication, a rights grant, or task admission.

## Exact-byte selection and reopen

The native SDK API is `pinVaspProcarInput(sourceBytes, binding, selector)` followed by `inspectVaspProcar({sourceBytes, binding, selection})`. `sourceBytes` is a `Uint8Array`; it is copied before the first asynchronous digest, and SHA-256 is over those exact bytes. Line endings are not normalized. The receipt carries three SHA-256 digests: the exact source bytes, the canonical caller binding, and the canonical selection axes (spin component, repeated k occurrence, band, ion and exact channel token) together with the source and binding digests. Changing any axis or binding requires pinning again; a modified receipt does not reopen. These checks detect accidental substitution and do not authenticate caller assertions.

The headless CLI reads PROCAR bytes from standard input and reads a small JSON selector or receipt from a local path:

```text
node apps/headless/commands/vasp-procar.mjs pin selector.json
node apps/headless/commands/vasp-procar.mjs inspect receipt.json
```

For each command, provide the raw file on standard input. `pin` prints a JSON selection receipt. `inspect` requires the same bytes and rejects a different source digest or changed binding. The CLI does not write the receipt or source file. The serialized agent method is `catalogue.vasp-procar-printed`; its `sourceBase64` carries the exact byte sequence and its `operation` is `pin` or `inspect`. The agent caps source bytes at 1 MiB; the native SDK and CLI cap them at 8 MiB.

The required binding contains:

- caller-declared phase, task, source-run, original input SHA-256, and structure SHA-256;
- the three cell vectors in angstroms;
- one ordered site entry per PROCAR ion, with one-based ion index, unique site ID, element, fractional position, and occupancy;
- method name/version and a digest of the method parameter record;
- declared nonmagnetic or collinear layout, eV units, and a named energy zero.

These are caller-supplied assertions. The service pins them to the selection so later edits or a different ordered site list cannot be silently substituted. It cannot independently prove the stated source run, phase, structure, method, or task. It returns no provenance or rights approval.

The owned periodic workbench includes a local-file path to enter the binding and printed axes, pin and inspect in place, copy the compact JSON receipt, and reopen it against the same original bytes. It checks the encoded receipt plus the CLI newline against the 128 KiB reopen limit before exposing a reusable receipt. The headless CLI applies that same input cap to pin output, withholding a receipt that would not reopen. Editing metadata or axes and changing either file clears the prior report. The report displays raw source, binding and selection digests and keeps source verification, rights, scientific validation and admission explicitly withheld.

## Supported table shape and limits

The parser requires the complete advertised table: one PROCAR header, each printed k-point occurrence in order, every advertised band, every ion row, and the `tot` row for every band. Nonmagnetic input has one component. The supported collinear subset requires explicitly named, ordered `spin component 1` and `spin component 2` blocks, with the same k coordinates and weights in both. Collinear variants that repeat the counts header without named component blocks are withheld pending their exact schema. Repeated k coordinates remain distinct occurrences by their printed ordinal. The selected `kOccurrenceIndex` is zero-based while printed band and ion numbers remain one-based.

Limits are 8 MiB of source bytes, 4096 k-point occurrences, 512 bands, 512 ions, and 32 printed columns. Missing, duplicate, reordered, extra, or over-limit records are rejected. Channel headings must use a recognized aggregate shell (`s`, `p`, `d`, or `f`) or a complete recognized component set, and must match exactly in order on every band and spin block. Unknown headings, partial component sets, and mixed aggregate/component headings are withheld. Non-UTF-8 bytes, noncollinear/spinor or magnetization records, mismatched spin-block k sequences, and mismatched binding/table ion counts are withheld.

Totals are checked against their printed columns using the decimal precision present in each token. Each printed value contributes half of its last displayed decimal unit to the rounding tolerance. A small discrepancy explainable by rounding is accepted; a larger row or component-total discrepancy is rejected. No input values are normalized or repaired.

## Projection scope

The selected value is exactly one printed channel. Aggregate `p`, `d`, and `f` headings stay aggregate channels. A printed `tot` value stays the ion total across the listed channels. A named component such as `pz` is reported as that real-harmonic printed component, not as a pure magnetic-quantum-number `m` value. The inspector does not sum component columns, turn an aggregate into a component value, or infer a missing channel as zero. Occupancy, spin component, raw k coordinates, repeated occurrence, band, ion/site identity, channel token, value token, and parsed value are returned together.

## Source limits preserved

The existing NTU article remains a secondary figure-description excerpt: the original PROCAR/EIGENVAL members are unavailable, its structure header and point-count narrative conflict, and spin, energy zero, site species, rights, and task binding remain unresolved. This generic byte reader neither imports that excerpt as a complete PROCAR nor changes its `partial-facts-only` source status.

Synthetic parser fixtures are adversarial controls only. They are not source examples, scientific evidence, or admitted data.
