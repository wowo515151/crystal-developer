# Conditional detector noise engineering reference

This implementation exercises the native detector noise calculation with the
Hamamatsu S1223 worked example. CD-062's numerical scope was accepted after hosted
run 46728586976 passed 50 groups with zero strict diagnostics. The exact source and
artifact identities are in [the verification receipt](verification/detector-noise-reference-20261201.json).
Source-pack adoption, experimental validation and public R2 availability remain separate.

The [manufacturer guide](https://hub.hamamatsu.com/us/en/technical-notes/detector-selection/the-wits-guide-to-selecting-a-photodetector.html),
under intensity selection, reports peak NEP 9.4e-15 W/sqrt(Hz) at 960 nm, peak
responsivity 0.6 A/W and responsivity 0.4 A/W at 600 nm. Its example displays
14e-15 W/sqrt(Hz) at 600 nm and 4.4e-12 W for a 100 kHz detection bandwidth,
excluding signal photon shot noise. Only these numerical facts are retained.

The independent 90-digit Python Decimal oracle calculates equivalent current ASD
5.64e-15 A/sqrt(Hz), transferred spectral NEP 1.41e-14 W/sqrt(Hz), and conditional
RMS power 4.458811500837415e-12 W. Current ASD is inferred from reference NEP and
responsivity under the declared wavelength-independent-current-noise assumption.
It is never described as measured ASD or decomposed into fabricated components.
The new strict `reference-nep` native input preserves the reference NEP,
responsivity, wavelength, source and transfer declaration in its output DTO.
The reference responsivity must also match the native response at that reference
wavelength within the existing binary64 arithmetic tolerance, preventing an
incompatible reference knot from silently changing the noise scale.

Published intermediate rounding matters: using 14e-15 gives
4.427188724235731e-12 W, which agrees with displayed 4.4e-12 within half the last
displayed digit (5e-14 W). The unrounded chain rounds to 4.5e-12 and falls outside
that display interval. The oracle records both differences; no tolerance was
widened to hide this distinction. The spectral display tolerance is 0.5e-15
W/sqrt(Hz). Exact arithmetic comparisons use relative tolerance 2e-12. These
software/display tolerances do not estimate physical uncertainty.

Native calculations require software declarations absent from the guide: bias
0 V, temperature 300 K, a software-only orientation and linear power range
0 to 1 W. None is a measured S1223 condition. Two independently calculated EQE
knots adapt the guide responsivities to the existing no-gain external-EQE API;
they are not reported EQE and provide no independent response validation. No
interpolation or extrapolation is authorized.

Square-root bandwidth integration is conditional on white current noise and a
unit-gain top-hat band from 0 to 100000 Hz with explicitly declared ENBW 100000 Hz.
The guide does not establish an experimentally characterized ENBW or flat noise
band. Missing ENBW, missing/partial white-band coverage and unverified frequency
response disable dependent outputs. A cutoff frequency does not supply ENBW.

The [manufacturer datasheet](https://www.hamamatsu.com/content/dam/hamamatsu-photonics/sites/documents/99_SALES_LIBRARY/ssd/s1223_series_kpin1050e.pdf)
(KPIN1050E02, February 2013, page 1) lists effective area 6.6 mm2, whereas the
guide rectangle gives 6.72 mm2. Benchmark area remains unknown; native
detectivity and irradiance therefore abstain. Separate explicitly hypothetical
1 cm2 and 0.25 cm2 area controls verify Jones units and square-root area scaling.
The datasheet's NEP reverse-bias magnitude 20 V, ambient temperature 25 C and
30 MHz minus-3dB cutoff are context/discrepancy facts, not permission to fill the
guide's missing context or substitute a cutoff for ENBW. Native speed remains
unknown.

`noise-source-pin.json` pins the bounded manually inspected factual record,
with UTF-8 CRLF-to-LF normalization. It does **not** pin fetched HTML/PDF bytes:
both representation digests are explicitly null. Manufacturer attribution,
locators, inspection date, unknowns and rights limits remain in the record.
No full article, figure, table, copied formula, executable or source code was
downloaded. Source licensing and reproduction permission are not established;
no source redistribution is asserted. This record is not added to admitted data
packs or reviewed remote-source pins.

Run `node scripts/check-detector-noise-reference.mjs` from the source root for
first-party offline verification with Node 24 and stdlib Python. It checks the
frozen Decimal oracle, bounded extraction pin, provenance tamper cases, native
authority/DTO boundaries, unknown gates, conditional unit controls and all 37
existing detector cases. It executes no third-party package and makes no network
request. The manual, default-branch, authorization-gated hosted workflow adds
strict TypeScript checks using the existing reviewed dependencies. It is not
dispatched automatically. Evidence retains fixed check names, counts, hashes,
bounded diagnostic positions and explicit limitations; no source bodies or
arbitrary exception messages.
