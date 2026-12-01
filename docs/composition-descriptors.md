# Atomic-number composition descriptors

This is one first-party numerical feature profile for future candidate-model work. It performs no training, label selection, acquisition, model admission or prediction. The failed earlier formation first-fit remains a failed experiment. New descriptors do not establish that a later model will be accurate.

`atomic-number-stoichiometry-v1` uses only atomic number Z from the accepted 118-element schema order. Its exact source bytes have SHA256 `7de7527ac279d2409adce8bec327c7b3edd2cf4429b5d08a0899c44f23c3d6aa`. Both implementations require all 118 unique symbols and the H1/He2/C6/O8/Fe26/Og118 landmarks. No external atomic-mass, radius, electronegativity or descriptor table is acquired. The closed canonical feature definition has SHA256 `58ade93d16a7f7b04afadd9bc0e647663b6bd111b8abd7198b46c67882c20720`.

The mathematical input is a closed `{basis,basisStatus,elements}` projection of the existing Composition DTO: basis must explicitly be `atom-count-ratio`, status `exact`, and each distinct accepted element has a positive integer or rational string with at most 40 digits per numerator/denominator. A full native scientific caller first validates/normalizes the complete Composition and provenance through `normalizeComposition`; this projection is not a replacement scientific validator. Formula labels, quantities with unresolved bases, guest feature values, geometry and prototype classifications cannot substitute for the explicit amounts.

For positive amounts a_i, the exact rational fractions are f_i=a_i/Σa. The stable order and units are:

| Index | Feature | Definition | Unit |
| --- | --- | --- | --- |
| 0 | count-elements | Number of distinct positive species entries | 1 |
| 1–5 | stoich-L2/L3/L5/L7/L10 | (Σ f_i^p)^(1/p), p=2,3,5,7,10 | 1 |
| 6 | entropy-natural | −Σ f_i ln(f_i) | 1 |
| 7 | mean-Z | Σ f_i Z_i | 1 |
| 8 | sd-Z | sqrt(Σ f_i (Z_i−mean-Z)^2) | 1 |
| 9–11 | min-Z, max-Z, range-Z | Minimum, maximum and their difference | 1 |
| 12 | oxygen-fraction | Exact normalized oxygen fraction rounded to binary64; 0 if oxygen is explicitly absent | 1 |

Composition entropy here is a dimensionless numerical feature, not measured or thermodynamic entropy. Atomic numbers and these formulas allow composition-based generalization beyond one-hot identity without promising scientific quality. Equal proportional formulas and element permutations produce the same vector, but do not merge Phase/Specimen identities or processing histories.

Exact integer arithmetic reduces and sums ratios in ascending Z order before rounding each normalized fraction directly to nearest-even binary64. It does not separately round large numerator/denominator integers. Norms use maximum scaling; atomic variance uses two passes. Python and native TypeScript use the same scalar loop order, but platform log/power implementations need not be bit-identical. The parity tolerance is 2e−13 times max(1,|expected|); the beyond-2^53 fraction fixture also checks exact binary64 agreement. Small Lp contributions may round away without implying that an element is absent; element count, explicit support and positive oxygen fractions remain separately present. These are point computations, not uncertainty estimates or certified intervals.

The fixed profile accepts 1–118 elements, 13 features (32 maximum), 32 KiB input, 40-digit amounts, 16,384-bit reduced rationals, 32,768-bit intermediate operands, 1,024 rational operations and 200,000 Euclidean iterations. Bound exhaustion rejects rather than dropping elements or imputing values. No train/test normalization occurs here; model normalization remains train-only in the separate fitting implementation.

Native `createCompositionDescriptorProfile(exactElementSchemaText, nativeHash)` binds the source and profile hashes. The hash callback is a trusted native cryptographic service, never a wire-provided function. `prepareCompositionDescriptors` issues an immutable private-WeakMap vector; copied profile/vector JSON cannot grant native access. `compositionDescriptorValues` returns a frozen vector bound to the exact issued profile. This capability authorizes one numerical projection only, with `scientificAdmission:false`, no geometry use, no inherited properties and no SDK availability.

The candidate checker plans 34 groups: 14 Python analytic/resource groups, 15 native groups, three Python/native parity groups and two actual generated-validator/native-normalizer groups. Local first-party execution passed the first 32 groups. Hosted strict semantics, exact generated artifacts and the final two authoritative groups remain required evidence. The manual, default-branch, read-only workflow uses existing reviewed hosted dependencies; reports retain only fixed check names, positions, codes, counts and hashes. No datasets, models, source bodies or third-party dependency artifacts are returned.
