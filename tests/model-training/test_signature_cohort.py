import importlib.util
import hashlib
from unittest.mock import patch
from pathlib import Path
import unittest

ROOT = Path(__file__).resolve().parents[2]
spec = importlib.util.spec_from_file_location("signature_study_test", ROOT / "model-pipeline/signature-cohort-study.py")
study = importlib.util.module_from_spec(spec)
spec.loader.exec_module(study)


class SignatureCohortTests(unittest.TestCase):
    def test_verified_catalog_component_bound(self):
        import json
        fixture = json.loads((ROOT / "docs/verification/cd057-catalog-component-bound-51218250925.json").read_bytes())
        bound = study.G.CORE.original_role_count_bound(fixture["componentSummary"], fixture["minimumCompositions"])
        self.assertEqual({r: v["resolvedComponentCompositions"] for r, v in bound["byOriginalRole"].items()},
                         {"training": 132, "selection": 82, "calibration": 117, "evaluation": 36})
        self.assertEqual({r: v["countShortfall"] for r, v in bound["byOriginalRole"].items()},
                         {"training": 68, "selection": 0, "calibration": 0, "evaluation": 14})
        self.assertFalse(bound["necessaryCountBoundMet"])
        self.assertFalse(bound["structuralEligibilityEstablished"])
        self.assertFalse(bound["fitAuthorized"])

    def test_original_role_bound_does_not_reassign_or_admit(self):
        core = study.G.CORE
        roles = core.ROLES
        columns = (*roles, "unknown")
        matrix = {r: {c: {"compositions": 0, "records": 0} for c in columns} for r in roles}
        for r in roles:
            matrix[r][r] = {"compositions": 2, "records": 3}
            matrix[r]["unknown"] = {"compositions": 1, "records": 2}
        counts = {c: {"compositions": sum(matrix[r][c]["compositions"] for r in roles),
                      "records": sum(matrix[r][c]["records"] for r in roles)} for c in columns}
        summary = {"componentsSpanningOriginalChemistryRoles": 0,
                   "originalChemistryRoleToPrototypeRole": matrix, "roleCounts": counts}
        bound = core.original_role_count_bound(summary, {r: 3 for r in roles})
        self.assertFalse(bound["necessaryCountBoundMet"])
        self.assertFalse(bound["fitAuthorized"])
        self.assertTrue(all(bound["byOriginalRole"][r]["countShortfall"] == 1 for r in roles))
        summary["componentsSpanningOriginalChemistryRoles"] = 1
        with self.assertRaises(ValueError):
            core.original_role_count_bound(summary, {r: 3 for r in roles})

    def test_bounded_output_diagnostics_do_not_change_catalog_acceptance(self):
        runner = study.G.AFLOW
        self.assertEqual(runner._output_diagnostic("[]")["shape"], "empty-array")
        self.assertEqual(runner._output_diagnostic("{")["shape"], "non-json")
        self.assertEqual(runner._output_diagnostic("{}")["shape"], "root-object")
        data = '[{"structure_representative":{"name":"input"},"structures_duplicate":[]}]'
        d = runner._output_diagnostic(data)
        self.assertEqual(d["examples"]["representativeName"], ["input"])
        self.assertIsNone(study.G.CORE.catalog_labels(runner._parse_matches(data)))
        summary = study.diagnostic_summary({0: None, 1: None, 2: None},
            {0: "matches-observed", 1: "malformed-or-empty-json", 2: "malformed-or-empty-json"},
            {0: d, 1: runner._output_diagnostic("[]"), 2: runner._output_diagnostic("{")})
        self.assertEqual(summary["categories"], {"parsed-no-catalog-label": 1, "empty-json-array": 1, "non-json": 1})
        self.assertNotIn("examples", runner._output_diagnostic('{"untrusted":"ignored"}'))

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

    def test_poscar_cartesian_and_direct_preserve_known_cell_and_site_bindings(self):
        cell = [[2, 0, 0], [1, 3, 0], [0, 0, 4]]
        common = {"lattice": {"vectors": cell, "convention": "row_vectors", "unit": "angstrom"},
                  "periodic": [True, True, True]}
        def site(identifier, element, field, xyz):
            return {"id": identifier, "species": [{"element": element, "occupancy": 1}], field: xyz}
        cart = {**common, "coordinateMode": "cartesian",
                "sites": [site("o", "O", "cartesian", [1.5, 1.5, 2]),
                          site("al", "Al", "cartesian", [0.75, 0.75, 1])]}
        direct = {**common, "sites": [site("o", "O", "fractional", [0.5, 0.5, 0.5]),
                                     site("al", "Al", "fractional", [0.25, 0.25, 0.25])]}
        c, cb = study.G.AFLOW._poscar_and_binding(cart)
        d, db = study.G.AFLOW._poscar_and_binding(direct)
        prefix = b"AFLOW JARVIS reference input\n1.0\n2  0  0\n1  3  0\n0  0  4\nAl  O\n1  1\n"
        self.assertEqual(c, prefix + b"Cartesian\n0.75  0.75  1\n1.5  1.5  2\n")
        self.assertEqual(d, prefix + b"Direct\n0.25  0.25  0.25\n0.5  0.5  0.5\n")
        c_binding = b'[{"cartesian":["0.75","0.75","1"],"element":"Al","siteId":"al"},{"cartesian":["1.5","1.5","2"],"element":"O","siteId":"o"}]'
        d_binding = b'[{"element":"Al","fractional":["0.25","0.25","0.25"],"siteId":"al"},{"element":"O","fractional":["0.5","0.5","0.5"],"siteId":"o"}]'
        self.assertEqual(cb, hashlib.sha256(c_binding).hexdigest())
        self.assertEqual(db, hashlib.sha256(d_binding).hexdigest())
        for bad in ({**cart, "coordinateMode": "unknown"},
                    {**cart, "sites": [{**cart["sites"][0], "fractional": [0, 0, 0]}]},
                    {**cart, "sites": [{**cart["sites"][0], "cartesian": [0, float("nan"), 0]}]}):
            with self.assertRaises(ValueError):
                study.G.AFLOW._poscar_and_binding(bad)

    def test_scheduler_releases_inflight_processes_on_invalid_result(self):
        runner = study.G.AFLOW
        policy = study.G.load_policy()
        handles = [{"started": study.time.monotonic()}, {"started": study.time.monotonic()}]
        with patch.object(runner, "_start_matches", side_effect=[(h, None) for h in handles]), \
             patch.object(runner, "_finish_matches_if_complete", return_value={
                 "state": "matches-observed", "prototypeNames": [123]}), \
             patch.object(runner, "_stop_matches", return_value={"state": "trial-deadline"}) as stop:
            with self.assertRaises(ValueError):
                study.G._prototype_scheduler(None, {0: None, 1: None}, None, study.time.monotonic() + 120, policy)
        self.assertEqual(stop.call_count, 1)
        self.assertIs(stop.call_args.args[0], handles[1])

    def test_control_modes_share_known_cell_and_site_order(self):
        direct, cart = study.control_records()
        self.assertEqual(direct["lattice"], cart["lattice"])
        self.assertEqual([s["species"] for s in direct["sites"]], [s["species"] for s in cart["sites"]])
        self.assertEqual(cart["sites"][1]["cartesian"], [0, 2, 2])
        self.assertEqual(direct["sites"][1]["fractional"], [0, .5, .5])
        self.assertNotEqual(study.G.AFLOW._poscar_and_binding(direct)[1],
                            study.G.AFLOW._poscar_and_binding(cart)[1])

    def test_preparation_join_requires_exact_membership(self):
        groups = [{"compositionKey": "a", "role": "training", "recordOrdinals": [0, 1]}]
        for prepared in ({0: "ready"}, {0: "ready", 1: "ready", 2: "ready"}):
            with self.assertRaises(ValueError):
                study.readiness_bound(groups, prepared)
        with self.assertRaises(ValueError):
            study.readiness_bound(groups + groups, {0: "ready", 1: "ready"})

if __name__ == "__main__":
    unittest.main()
