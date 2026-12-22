"""Synthetic checks of the prospective joint structural split; no source data."""
import importlib.util
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]
def owned(name, path):
    spec = importlib.util.spec_from_file_location(name, ROOT / path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module

C = owned("split_core", "model-pipeline/broad_cohort_grouping_core.py")
S = owned("joint_split", "model-pipeline/broad_compact_grouping.py")
AXES = ("chemistry", "source-symmetry-proxy", "source-geometry-fingerprint", "near-duplicate-proxy")
POLICY = {"minimumCompositions": {"training": 1, "selection": 1, "calibration": 1, "evaluation": 1}}

def group(key, role, ordinals):
    return {"compositionKey": key, "role": role, "composition": [("A", 1), ("B", 1)],
            "recordOrdinals": ordinals}

def prepared(ordinals):
    return {i: {"keys": {axis: axis + str(i) for axis in AXES}} for i in ordinals}

class JointSplitTests(unittest.TestCase):
    def test_preflight_bounds_retention_without_treating_unplanned_pairs_as_negative(self):
        groups = [group("a", "training", [1]), group("b", "selection", [2]),
                  group("c", "calibration", [3]), group("d", "evaluation", [4])]
        partial = S.anonymous_plan(groups, 2)
        self.assertEqual(dict(S.optimistic_retained_counts(groups, partial)), {})
        full = S.anonymous_plan(groups, 12)
        self.assertEqual(dict(S.optimistic_retained_counts(groups, full)),
                         {"training": 1, "selection": 1, "calibration": 1, "evaluation": 1})
        broken = {**full, "crossRoleDegree": {1: 3}}
        with self.assertRaises(ValueError):
            S.optimistic_retained_counts(groups, broken)

    def test_pair_budget_is_actual_bidirectional_calls_and_preserves_denominator(self):
        groups = [group("a", "training", [1, 2]), group("b", "selection", [3]),
                  group("c", "evaluation", [4])]
        plan = S.anonymous_plan(groups, 2)
        self.assertEqual(plan["candidatePairs"], 5)
        self.assertEqual(plan["pairs"], [(1, 3)])
        self.assertEqual(plan["unexaminedPairs"], 4)
        with self.assertRaises(ValueError):
            S.anonymous_plan(groups, 1)

    def test_cross_role_positive_and_unknown_prototype_quarantine_without_reassignment(self):
        groups = [group("a", "training", [1]), group("b", "selection", [2]),
                  group("c", "calibration", [3]), group("d", "evaluation", [4])]
        plan = S.anonymous_plan(groups, 12)
        plan["results"] = [[True, True] if p == (1, 2) else [False, False] for p in plan["pairs"]]
        rows, summary = S.freeze(groups, prepared(range(1, 5)),
            {1: ["p1"], 2: ["p2"], 3: None, 4: ["p4"]}, plan, {"complete": True}, C, POLICY)
        self.assertEqual([r["role"] for r in rows], [None, None, None, "evaluation"])
        self.assertFalse(summary["fitEligible"])
        self.assertEqual(summary["quarantineReasons"], {"cross-original-role": 2, "unresolved-prototype": 1})

    def test_unexamined_or_asymmetric_relations_never_pass_even_with_counts(self):
        groups = [group(str(i), role, [i]) for i, role in enumerate(("training", "selection", "calibration", "evaluation"))]
        plan = S.anonymous_plan(groups, 12)
        plan["results"] = [[False, False] for _ in plan["pairs"]]
        labels = {i: ["p" + str(i)] for i in range(4)}
        _, good = S.freeze(groups, prepared(range(4)), labels, plan, {"complete": True}, C, POLICY)
        self.assertTrue(good["fitEligible"])
        plan["results"][0] = [True, False]
        _, bad = S.freeze(groups, prepared(range(4)), labels, plan, {"complete": True}, C, POLICY)
        self.assertFalse(bad["fitEligible"])
        self.assertEqual(bad["anonymousPairCounts"]["asymmetric"], 1)

    def test_signature_reduces_supercells_and_excludes_unlike_ratios(self):
        self.assertEqual(S.anonymous_signature([["A", 2], ["B", 4]]), (1, 2))
        self.assertEqual(S.anonymous_signature([["X", 1], ["Y", 2]]), (1, 2))
        groups = [group("a", "training", [1]), group("b", "selection", [2]),
                  group("c", "evaluation", [3])]
        groups[2]["composition"] = [["A", 1], ["B", 2]]
        plan = S.anonymous_plan(groups, 2)
        self.assertEqual(plan["candidatePairs"], 1)
        self.assertEqual(plan["signatureExcludedPairs"], 2)
        self.assertEqual(plan["pairs"], [(1, 2)])
        plan["results"] = [[None, None]]
        rows, _ = S.freeze(groups, prepared(range(1, 4)),
            {i: ["p" + str(i)] for i in range(1, 4)}, plan, {"complete": True}, C, POLICY)
        self.assertEqual([r["reason"] for r in rows],
                         ["unresolved-cross-role-anonymous", "unresolved-cross-role-anonymous", None])

if __name__ == "__main__":
    unittest.main()
