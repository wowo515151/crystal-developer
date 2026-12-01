# Compact linear and Gaussian coefficient evaluator

`linear-rbf-f64-v1` evaluates a direct standardized linear trend plus zero to 128 Gaussian landmark terms. It supports at most 128 input coordinates and a 512 KiB numeric model. The original RBF format is unchanged. With no landmarks, width is exactly one and this format is a linear model.

For raw coordinate x, z=(x-mean)/scale. The basis is z followed by exp(-squared_distance(z,centre)/(2 width²)); one intercept and one weight per basis entry produce the scalar output. There is no second basis standardization. The Gaussian definition was verified against the [primary scikit-learn documentation](https://scikit-learn.org/stable/modules/generated/sklearn.metrics.pairwise.rbf_kernel.html). This is an explicit finite basis, not a full kernel method or a library implementation claim.

Training alone must set normalization, landmarks and the median-positive-training-pair-distance width. The parser checks their declared shape and bounds; it cannot prove training provenance. A separate versioned campaign records that evidence. Raw and standardized entry points share the exact input support box. Unsupported coordinates, preprocessing numerical loss, nonzero product underflow and out-of-range predictions abstain. Gaussian rounded zero is a legal basis value.

The closed data model declares an eV/atom output convention. Parsing it grants no native model authority or scientific admission. Target identity, rights, uncertainty, exposed-data validation limits and applicability need separate reviewed receipts. No real trained model, browser or device performance claim follows from synthetic numeric tests.

The check covers closed fields, inert inspection, malformed input, exact normalizer use, support, signed/zero values, numerical extremes and the full 128-by-128 bound. Nine independent Python Decimal90 expressions check binary64 results. Hosted strict TypeScript checks use existing reviewed dependencies. Finite completion: 13 numeric groups, one nine-case parity group, zero strict diagnostics; no repeated real-data experiment is part of this workflow.
