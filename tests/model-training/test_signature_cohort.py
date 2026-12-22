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

    def test_unknown_bridge_and_cross_role_quarantine(self):
        groups = [{"compositionKey": key * 64, "role": role, "recordOrdinals": [i]}
                  for i, (key, role) in enumerate((("a", "training"), ("b", "selection"),
                                                   ("c", "training"), ("d", "evaluation")))]
        # The unresolved second record still bridges its observed labels when
        # another variant is present.
        groups[1]["recordOrdinals"].append(4)
        rows, counts, reasons = study.freeze_prototypes(groups, {0: ["X"], 1: ["X", "Y"], 2: ["Y"],
                                                                  3: ["Z"], 4: None})
        self.assertEqual(counts, {"quarantined": 3, "evaluation": 1})
        self.assertEqual(reasons, {"unresolved-prototype": 3})
        self.assertEqual([r["role"] for r in rows], [None, None, None, "evaluation"])
        _, counts, reasons = study.freeze_prototypes(groups[:2], {0: ["X"], 1: ["X"], 4: ["X"]})
        self.assertEqual(counts, {"quarantined": 2})
        self.assertEqual(reasons, {"cross-original-role": 2})


if __name__ == "__main__":
    unittest.main()
