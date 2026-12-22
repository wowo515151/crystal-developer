"""Synthetic-only tests for fixed broad cohort sampling and grouping bookkeeping."""
import hashlib
import importlib.util
import json
from pathlib import Path
import unittest


ROOT = Path(__file__).resolve().parents[2]
CORE_SPEC = importlib.util.spec_from_file_location(
    "broad_cohort_grouping_core", ROOT / "model-pipeline/broad_cohort_grouping_core.py")
C = importlib.util.module_from_spec(CORE_SPEC)
CORE_SPEC.loader.exec_module(C)
POLICY = json.loads((ROOT / "model-pipeline/broad-cohort-grouping-policy.json").read_bytes())
ROLES = C.ROLES


def key(value):
    return hashlib.sha256(value.encode("ascii")).hexdigest()


def group(role, value, ordinals):
    composition = [["Al", 1], ["Si", 1]]
    return {"compositionKey": key(value), "role": role,
            "composition": composition, "recordOrdinals": list(ordinals)}


class FrozenSelectionTests(unittest.TestCase):
    def test_policy_freezes_broad_snapshot_baseline_quotas_and_shared_runtime_budget(self):
        self.assertEqual(POLICY["source"]["broadMembership"], {
            "records": 46015, "compositions": 33729, "chemistries": 15378,
            "membershipSHA256": "c2fc0853aa80c32dee0ea72cb5d8485c7cf0d58e3d29e2b0ed27acd3c122cc05"})
        self.assertEqual(POLICY["baselineReproduction"]["membershipSHA256"],
                         "8336e5ee19ec8c98bfac32cc91e1db45191a12404e665b44e263044b59bf0a81")
        self.assertEqual(POLICY["selection"]["roleQuotas"], {
            "training": 512, "selection": 205, "calibration": 154, "evaluation": 153})
        self.assertEqual(sum(POLICY["selection"]["roleQuotas"].values()), 1024)
        self.assertEqual(POLICY["selection"]["recordBound"], 4096)
        self.assertEqual(POLICY["aflowPrototypeAxis"]["callBounds"]["overallSeconds"], 2400)
        self.assertIn("both prototype calls and same-species duplicate calls",
                      POLICY["aflowPrototypeAxis"]["callBounds"]["scope"])
        self.assertEqual(POLICY["sameSpeciesDuplicateAxis"]["maximumPairCalls"], 20000)
        self.assertEqual(POLICY["sameSpeciesDuplicateAxis"]["maximumFullyBidirectionalPairs"], 10000)
        self.assertFalse(POLICY["scienceLimits"]["modelFittingPerformed"])

    def test_hash_ranked_sample_is_deterministic_and_retains_every_variant(self):
        quotas = POLICY["selection"]["roleQuotas"]
        groups = []
        ordinal = 0
        for role in ROLES:
            for index in range(quotas[role]):
                groups.append(group(role, f"{role}-{index}", [ordinal]))
                ordinal += 1
        seed = POLICY["selection"]["seed"]
        training_rank = sorted((C.sha256(C.canonical([seed, "training", row["compositionKey"]])), row)
                               for row in groups if row["role"] == "training")
        aliased = training_rank[0][1]
        aliased["recordOrdinals"].append(ordinal)
        first, first_summary = C.sample_compositions(groups, POLICY)
        second, second_summary = C.sample_compositions(groups, POLICY)
        self.assertEqual(first_summary, second_summary)
        self.assertEqual(first_summary["selectedCompositions"], 1024)
        self.assertEqual(first_summary["selectedCompositionCounts"], quotas)
        self.assertEqual(first_summary["selectedRecords"], 1025)
        selected_group = next(row for row in first if row["compositionKey"] == aliased["compositionKey"])
        self.assertEqual(selected_group["recordOrdinals"], aliased["recordOrdinals"])
        self.assertEqual(first_summary["selectedMembershipSHA256"], second_summary["selectedMembershipSHA256"])
        self.assertNotIn("JVASP-", json.dumps(first_summary))

    def test_oversubscribed_selection_matches_independent_rank_order_not_input_prefix(self):
        quotas = POLICY["selection"]["roleQuotas"]
        seed = POLICY["selection"]["seed"]
        groups = []
        ordinal = 0
        independently_ranked = {}
        for role in ROLES:
            role_groups = []
            for index in range(quotas[role] + 3):
                item = group(role, f"oversubscribed-{role}-{index}", [ordinal])
                ordinal += 1
                canonical_rank_input = json.dumps([seed, role, item["compositionKey"]],
                                                  ensure_ascii=True, separators=(",", ":")).encode("ascii")
                rank = hashlib.sha256(canonical_rank_input).hexdigest()
                role_groups.append((rank, item["compositionKey"], item))
            expected = sorted(role_groups, key=lambda entry: (entry[0], entry[1]))[:quotas[role]]
            independently_ranked[role] = {entry[1] for entry in expected}
            groups.extend(entry[2] for entry in role_groups)
        best_training = min((entry for entry in groups if entry["role"] == "training"),
                            key=lambda entry: hashlib.sha256(json.dumps(
                                [seed, "training", entry["compositionKey"]], ensure_ascii=True,
                                separators=(",", ":")).encode("ascii")).hexdigest())
        best_training["recordOrdinals"].append(ordinal)

        selected, summary = C.sample_compositions(groups, POLICY)
        reverse_selected, reverse_summary = C.sample_compositions(list(reversed(groups)), POLICY)
        self.assertEqual(summary, reverse_summary)
        self.assertEqual({role: {entry["compositionKey"] for entry in selected if entry["role"] == role}
                          for role in ROLES}, independently_ranked)
        selected_alias = next(entry for entry in selected if entry["compositionKey"] == best_training["compositionKey"])
        self.assertEqual(selected_alias["recordOrdinals"], best_training["recordOrdinals"])
        reverse_alias = next(entry for entry in reverse_selected
                             if entry["compositionKey"] == best_training["compositionKey"])
        self.assertEqual(reverse_alias["recordOrdinals"], best_training["recordOrdinals"])
        self.assertEqual(summary["selectedRecords"], 1025)

    def test_insufficient_role_quota_fails_and_all_variant_overflow_is_reported_without_substitution(self):
        quotas = POLICY["selection"]["roleQuotas"]
        groups = []
        ordinal = 0
        for role in ROLES:
            for index in range(quotas[role]):
                groups.append(group(role, f"quota-{role}-{index}", list(range(ordinal, ordinal + 5))))
                ordinal += 5
        selected, summary = C.sample_compositions(groups, POLICY)
        self.assertEqual(len(selected), 1024)
        self.assertEqual(summary["selectedRecords"], 5120)
        self.assertFalse(summary["recordBoundMet"])
        self.assertEqual(summary["recordsOverBound"], 5120 - POLICY["selection"]["recordBound"])
        with self.assertRaisesRegex(C.GroupingError, "SAMPLE_ROLE_QUOTA_UNAVAILABLE"):
            C.sample_compositions(groups[1:], POLICY)


class DuplicatePairAccountingTests(unittest.TestCase):
    def test_pair_planner_is_same_composition_only_stable_and_budgets_actual_calls(self):
        a, b, c = key("a"), key("b"), key("c")
        records = [
            {"compositionKey": a, "recordOrdinal": 3},
            {"compositionKey": a, "recordOrdinal": 1},
            {"compositionKey": a, "recordOrdinal": 2},
            {"compositionKey": b, "recordOrdinal": 5},
            {"compositionKey": b, "recordOrdinal": 4},
            {"compositionKey": c, "recordOrdinal": 6},
        ]
        plan = C.plan_same_species_pairs(records, maximum_cli_calls=4)
        self.assertEqual(plan["candidatePairs"], 4)
        self.assertEqual(plan["plannedCliCalls"], 4)
        self.assertEqual(len(plan["plannedPairs"]), 2)
        self.assertEqual(plan["unexaminedPairs"], 2)
        repeated = C.plan_same_species_pairs(list(reversed(records)), maximum_cli_calls=4)
        self.assertEqual(plan["plannedPairs"], repeated["plannedPairs"])
        summary = C.summarize_pair_results(plan, [[True, True], [True, False]])
        self.assertEqual(summary["bothPositive"], 1)
        self.assertEqual(summary["asymmetric"], 1)
        self.assertEqual(summary["unknownOrUnexaminedPairs"], 3)
        self.assertFalse(summary["complete"])

    def test_pair_results_preserve_one_sided_and_unknown_directions(self):
        composition = key("same-composition")
        plan = C.plan_same_species_pairs([
            {"compositionKey": composition, "recordOrdinal": 0},
            {"compositionKey": composition, "recordOrdinal": 1},
            {"compositionKey": composition, "recordOrdinal": 2},
        ], maximum_cli_calls=20)
        summary = C.summarize_pair_results(plan, [[True, None], [None, None], [False, False]])
        self.assertEqual(summary["oneDirectionOnly"], 1)
        self.assertEqual(summary["unknownBothDirections"], 1)
        self.assertEqual(summary["bothNegative"], 1)


class ResolutionAndPrototypeGroupingTests(unittest.TestCase):
    def test_catalog_parser_excludes_common_input_representatives_and_only_keeps_full_labels(self):
        first = C.catalog_labels(["common-input-name", "AB_cF8_225_a_b-001"])
        second = C.catalog_labels(["common-input-name", "AB_cP2_221_a_b-002"])
        self.assertEqual(first, ["AB_cF8_225_a_b-001"])
        self.assertEqual(second, ["AB_cP2_221_a_b-002"])
        self.assertIsNone(C.catalog_labels(["common-input-name", "prototype-7"]))
        self.assertEqual(C.catalog_labels([
            "A108B24C11D24_cP334_222_h4i_i_bf_i-001",
            "AB2C4D_oP32_34_ab_abc_4c_c-001"]),
            ["A108B24C11D24_cP334_222_h4i_i_bf_i-001",
             "AB2C4D_oP32_34_ab_abc_4c_c-001"])

    def test_resolution_counts_compositions_and_records_by_original_chemistry_role(self):
        groups = [
            group("training", "train-partial", [0, 1, 2]),
            group("selection", "selection-unknown", [3, 4]),
            group("calibration", "cal-complete", [5]),
            group("evaluation", "eval-complete", [6]),
        ]
        states = {0: ["AFLOW_PROTO_A"], 1: None, 2: ["AFLOW_PROTO_B", "AFLOW_PROTO_C"],
                  3: None, 4: None, 5: ["AFLOW_PROTO_D"], 6: ["AFLOW_PROTO_E"]}
        result = C.summarize_resolution(groups, states)
        self.assertEqual(result["training"]["partiallyResolvedCompositions"], 1)
        self.assertEqual(result["training"]["partiallyResolvedRecords"], 3)
        self.assertEqual(result["training"]["resolvedRecordCalls"], 2)
        self.assertEqual(result["training"]["unresolvedRecordCalls"], 1)
        self.assertEqual(result["training"]["partiallyResolvedResolvedRecordCalls"], 2)
        self.assertEqual(result["training"]["partiallyResolvedUnresolvedRecordCalls"], 1)
        self.assertEqual(result["training"]["multipleLabelRecords"], 1)
        self.assertEqual(result["selection"]["unknownCompositions"], 1)
        self.assertEqual(result["selection"]["unknownRecords"], 2)
        self.assertEqual(result["calibration"]["fullyResolvedCompositions"], 1)

    def test_shared_labels_merge_transitively_before_unknown_component_quarantine(self):
        groups = [
            group("training", "train-bridge", [0, 1]),
            group("selection", "selection-bridge", [2]),
            group("calibration", "cal-complete-a", [3]),
            group("evaluation", "eval-complete-b", [4]),
            group("training", "train-unknown", [5]),
        ]
        labels = {
            0: ["AFLOW_PRIVATE_A", "AFLOW_PRIVATE_BRIDGE"],
            1: None,
            2: ["AFLOW_PRIVATE_BRIDGE"],
            3: ["AFLOW_PRIVATE_C"],
            4: ["AFLOW_PRIVATE_C", "AFLOW_PRIVATE_D"],
            5: None,
        }
        assigned = []

        def role_for(component_hash):
            assigned.append(component_hash)
            return ROLES[int(component_hash[0], 16) % 4]

        summary, record_roles = C.prototype_components(groups, labels, role_for)
        # The partial training composition bridges to the selected composition;
        # both become unknown and are not split apart by quarantining first.
        self.assertEqual(summary["roleCounts"]["unknown"]["compositions"], 3)
        self.assertEqual(summary["roleCounts"]["unknown"]["records"], 4)
        self.assertEqual(summary["componentsSpanningOriginalChemistryRoles"], 2)
        self.assertEqual(record_roles[0], "unknown")
        self.assertEqual(record_roles[2], "unknown")
        self.assertEqual(record_roles[5], "unknown")
        self.assertEqual(len(assigned), 1)
        self.assertNotIn("AFLOW_PRIVATE", json.dumps(summary))
        self.assertNotIn("JVASP-", json.dumps(summary))

    def test_all_unknown_is_incomplete_and_never_a_scientific_pass(self):
        groups = [group("training", "unknown-a", [0]), group("selection", "unknown-b", [1])]
        summary, roles = C.prototype_components(groups, {0: None, 1: None}, lambda _: "training")
        self.assertEqual(summary["state"], "incomplete-unknown")
        self.assertTrue(summary["allUnknown"])
        self.assertFalse(summary["fullyResolved"])
        self.assertFalse(summary["scientificAdmission"])
        self.assertEqual(roles, {0: "unknown", 1: "unknown"})


if __name__ == "__main__":
    unittest.main()
