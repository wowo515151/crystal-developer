# Owned candidate proposal interface

Open Hypothetical candidate proposals in the owned workbench. Load admitted selections, choose the parent and policy, and supply a run ID, seed and bounded budgets. Generate or cancel. The receipt preserves the source geometry, policy and site lineage.

The isolated native SDK exports `declaredCandidateChoices` and `runDeclaredCandidateProposal` from `packages/sdk/src/candidate-proposals.ts`. The native CLI accepts `--choices` or a single JSON request through `scripts/native-candidate-proposals.mjs`. The host owns the admitted selections and their pins. The caller cannot provide a prototype, policy or backend.

The current selection is the reviewed JARVIS JVASP-8555 NaCl parent and Na-to-K or unchanged policy. See [source and attribution](candidate-proposals.md). Additional selections require separate native source, rights and policy review. Unknown selections and excessive budgets fail.

The [hosted receipt](verification/candidate-proposals-native-20261220.json) records the exercised owned UI and isolated native SDK parity. The result is hypothetical and unrelaxed. It establishes no measured property, stability, synthesis, novelty, phase selectivity or producer eligibility. No production guest or compiler capability is enabled.
