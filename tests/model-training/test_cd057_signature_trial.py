import importlib.util
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("cd057_signature_trial_test", ROOT / "model-pipeline/signature-trial.py")
trial = importlib.util.module_from_spec(spec)
spec.loader.exec_module(trial)


class SignatureTrialTests(unittest.TestCase):
    def test_existing_invariant_and_quarantine_controls(self):
        trial.controls()

    def test_proxy_bridge_propagates_unknown_across_roles(self):
        groups = [
            {"compositionKey": str(i), "role": role, "composition": [[element, 1], ["O", n]],
             "recordOrdinals": [i]}
            for i, role, element, n in ((0, "training", "Al", 1), (1, "training", "Mg", 2),
                                        (2, "evaluation", "Si", 3))]
        axes = ("chemistry", "source-symmetry-proxy", "source-geometry-fingerprint", "near-duplicate-proxy")
        prepared = {i: {"keys": {axis: str(i) for axis in axes}} for i in range(3)}
        prepared[1]["keys"]["near-duplicate-proxy"] = "0"
        prepared[2]["keys"]["source-symmetry-proxy"] = "1"
        rows, counts, reasons = trial.eligibility(groups, prepared, {0: "ready", 1: "unsupported-or-unknown", 2: "ready"})
        self.assertEqual(counts["quarantined"], 3)
        self.assertEqual(reasons["cross-original-role"], 3)
        self.assertTrue(all(row["role"] is None for row in rows))

    def test_independent_ready_group_keeps_original_role(self):
        groups = [{"compositionKey": "a", "role": "selection", "composition": [["Al", 1], ["O", 1]],
                   "recordOrdinals": [7]}]
        axes = ("chemistry", "source-symmetry-proxy", "source-geometry-fingerprint", "near-duplicate-proxy")
        rows, counts, _ = trial.eligibility(groups, {7: {"keys": {k: k for k in axes}}}, {7: "ready"})
        self.assertEqual(counts["selection"], 1)
        self.assertEqual(rows[0]["role"], "selection")

    def test_missing_variant_fails_closed(self):
        groups = [{"compositionKey": "a", "role": "training", "composition": [["Al", 1], ["O", 1]],
                   "recordOrdinals": [7, 8]}]
        with self.assertRaises(ValueError):
            trial.eligibility(groups, {7: {"keys": {}}}, {7: "ready"})


    def test_nested_preparation_failure_preserves_classification(self):
        original = trial.PreparationFailure("version-rights", "VERSION_RIGHTS_IDENTITY")
        def fail():
            raise original
        with self.assertRaises(trial.PreparationFailure) as caught:
            trial.preparation_call("publisher", lambda: trial.preparation_call("version-rights", fail))
        self.assertIs(caught.exception, original)
        self.assertEqual((caught.exception.phase, caught.exception.code),
                         ("version-rights", "VERSION_RIGHTS_IDENTITY"))

    def test_nested_raw_failure_is_classified_once(self):
        def fail():
            raise ValueError("VERSION_RIGHTS_IDENTITY")
        with self.assertRaises(trial.PreparationFailure) as caught:
            trial.preparation_call("publisher", lambda: trial.preparation_call("version-rights", fail))
        self.assertEqual((caught.exception.phase, caught.exception.code),
                         ("version-rights", "VERSION_RIGHTS_IDENTITY"))


if __name__ == "__main__":
    unittest.main()
