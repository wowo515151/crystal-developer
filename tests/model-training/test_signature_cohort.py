import importlib.util
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("signature_study_test", ROOT / "model-pipeline/signature-cohort-study.py")
study = importlib.util.module_from_spec(spec)
spec.loader.exec_module(study)


class SignatureCohortTests(unittest.TestCase):
    def test_policy_and_role_intersection(self):
        p, base = study.policy()
        self.assertEqual(base["minimumCompositions"],
                         {"training": 200, "selection": 50, "calibration": 50, "evaluation": 50})
        assignment = study.G.PANELS.SURVEY.load_policy()
        assignment["assignment"]["seed"] = "jarvis-v11-anonymous-signature-axis-20261223-1"
        signature = study.G.CORE.sha256(study.G.CORE.canonical([1, 2]))
        role = study.G.PANELS.SURVEY.axis_partition(assignment, "family", signature)
        other = next(r for r in study.ROLES if r != role)
        groups = [
            {"compositionKey": "a" * 64, "composition": [["Al", 1], ["Mg", 2]], "role": role, "recordOrdinals": [1]},
            {"compositionKey": "b" * 64, "composition": [["Cu", 2], ["Zn", 1]], "role": other, "recordOrdinals": [2]}]
        accepted, ledger, counts = study.candidates(groups, assignment)
        self.assertEqual([g["compositionKey"] for g in accepted], ["a" * 64])
        self.assertEqual([r["retained"] for r in ledger], [True, False])
        self.assertEqual(counts, {"retained": 1, "axis-disagreement": 1})
        self.assertEqual(p["selection"]["sampleSize"], sum(p["selection"]["roleQuotas"].values()))

    def test_readiness_is_whole_composition_and_preserves_unknown(self):
        groups = [
            {"compositionKey": "a", "role": "training", "recordOrdinals": [0, 1]},
            {"compositionKey": "b", "role": "selection", "recordOrdinals": [2]},
            {"compositionKey": "c", "role": "evaluation", "recordOrdinals": [3]}]
        rows, compositions, records = study.readiness_bound(groups, {
            0: "ready", 1: "serializer-unsupported-cartesian", 2: "ready",
            3: "serializer-rejected-unclassified"})
        self.assertEqual([r["preparation"] for r in rows], ["partial", "complete", "unready"])
        self.assertTrue(all(r["prototype"] == "not-observed" and r["admittedRole"] is None for r in rows))
        self.assertEqual(compositions["training"], {"partial": 1})
        self.assertEqual(records["training"], {"ready": 1, "serializer-unsupported-cartesian": 1})

    def test_preparation_join_requires_exact_membership(self):
        groups = [{"compositionKey": "a", "role": "training", "recordOrdinals": [0, 1]}]
        for prepared in ({0: "ready"}, {0: "ready", 1: "ready", 2: "ready"}):
            with self.assertRaises(ValueError):
                study.readiness_bound(groups, prepared)
        with self.assertRaises(ValueError):
            study.readiness_bound(groups + groups, {0: "ready", 1: "ready"})

if __name__ == "__main__":
    unittest.main()
