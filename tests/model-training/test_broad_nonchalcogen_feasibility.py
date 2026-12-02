"""Synthetic stdlib-only checks for the frozen broad feasibility survey."""
import importlib.util
import io
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch
import zipfile


ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location(
    "broad_nonchalc_feasibility", ROOT / "model-pipeline/broad_nonchalcogen_feasibility.py")
M = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(M)
P = M.load_broad_policy()
BASELINE = M.BASE.load_policy()
PINS = json.loads((ROOT / "data-pipeline/reviewed-pins.json").read_bytes())


class UnreadableTarget:
    def __repr__(self):
        raise AssertionError("target value was inspected")

    def __float__(self):
        raise AssertionError("target value was converted")

    def __bool__(self):
        raise AssertionError("target value was tested")


def frame(jid, elements, target="present"):
    row = {
        "jid": jid,
        "func": "OptB88vdW",
        "spg_number": "225",
        "atoms": {
            "lattice_mat": [[4, 0, 0], [0, 4, 0], [0, 0, 4]],
            "elements": list(elements),
            "coords": [[index / 17, 0, 0] for index in range(len(elements))],
            "cartesian": False,
            "props": [],
        },
    }
    if target == "unreadable":
        row["formation_energy_peratom"] = UnreadableTarget()
    elif target == "null":
        row["formation_energy_peratom"] = None
    return row


def expected_baseline():
    return P["study"]["reproduceOriginalEightElementStudyBeforeBroadCounts"]


def baseline_result():
    expected = expected_baseline()
    return {
        "domainRecordsAfterReferenceExclusion": expected["records"],
        "domainCompositionsAfterReferenceExclusion": expected["compositions"],
        "domainChemistriesAfterReferenceExclusion": expected["chemistries"],
        "membershipSHA256": expected["membershipSHA256"],
        "chemistryRoleCounts": {
            role: dict(expected["roleCounts"][role]) for role in M.BASE.ROLES
        },
    }


class FrozenStudyTests(unittest.TestCase):
    def test_broad_domain_is_exact_first_83_schema_elements_minus_frozen_exclusions(self):
        schema = json.loads((ROOT / "packages/contracts/schemas/v1/Element.schema.json").read_bytes())
        self.assertEqual(len(schema["enum"][:83]), 83)
        expected = [symbol for symbol in schema["enum"][:83]
                    if symbol not in set(M.BASE.BROAD_EXCLUDED_ELEMENTS)]
        self.assertEqual(len(expected), 72)
        self.assertEqual(P["domain"]["elements"], expected)
        self.assertEqual(P["domain"]["atomicNumberRange"], [1, 83])
        self.assertTrue(set(BASELINE["domain"]["elements"]) <= set(expected))
        self.assertFalse(set(M.BASE.BROAD_EXCLUDED_ELEMENTS) & set(expected))

    def test_broad_and_original_policies_keep_seed_widths_minima_references_and_field_fixed(self):
        M.BASE.validate_policy(P)
        M.BASE.validate_policy(BASELINE)
        for key in ("assignment", "minimumCompositions", "referenceExclusion", "targetAvailability", "source", "bounds"):
            self.assertEqual(P[key], BASELINE[key])
        self.assertEqual(P["assignment"]["seed"], "jarvis-v11-nonchalcogen-feasibility-20261202-1")
        self.assertEqual(P["assignment"]["axisWidths"], {
            "training": 5000, "selection": 2000, "calibration": 1500, "evaluation": 1500})
        self.assertEqual(P["minimumCompositions"], {
            "training": 200, "selection": 50, "calibration": 50, "evaluation": 50,
            "basis": BASELINE["minimumCompositions"]["basis"]})
        self.assertIn("does not show every row was used", P["priorExposureDisclosure"]["wholeSourceTargetAggregates"])

    def test_reproduction_summary_is_exact_and_mismatch_fails_closed(self):
        expected = expected_baseline()
        counts = {
            "domainRecordsAfterReferenceExclusion": expected["records"],
            "domainCompositionsAfterReferenceExclusion": expected["compositions"],
            "domainChemistriesAfterReferenceExclusion": expected["chemistries"],
            "membershipSHA256": expected["membershipSHA256"],
            "chemistryRoleCounts": {
                role: dict(expected["roleCounts"][role]) for role in M.BASE.ROLES
            },
        }
        summary = M.verify_original_baseline(counts, expected)
        self.assertEqual(summary["membershipSHA256"], expected["membershipSHA256"])
        counts["membershipSHA256"] = "0" * 64
        with self.assertRaisesRegex(M.BroadFeasibilityError, "ORIGINAL_EIGHT_ELEMENT_REPRODUCTION_MISMATCH"):
            M.verify_original_baseline(counts, expected)

    def test_baseline_mismatch_stops_before_broad_survey(self):
        expected = expected_baseline()
        wrong = {
            "domainRecordsAfterReferenceExclusion": expected["records"],
            "domainCompositionsAfterReferenceExclusion": expected["compositions"],
            "domainChemistriesAfterReferenceExclusion": expected["chemistries"],
            "membershipSHA256": "0" * 64,
            "chemistryRoleCounts": {
                role: dict(expected["roleCounts"][role]) for role in M.BASE.ROLES
            },
        }
        with patch.object(M.BASE, "survey_records", return_value=wrong) as survey:
            with self.assertRaisesRegex(M.BroadFeasibilityError, "ORIGINAL_EIGHT_ELEMENT_REPRODUCTION_MISMATCH"):
                M.audit_two_studies([], [], BASELINE, P, PINS)
        survey.assert_called_once()

    def test_broad_survey_is_label_blind_and_reference_excluded(self):
        rows = [
            frame("JVASP-1002", ["Al", "Si"]),
            frame("JVASP-90001", ["Al", "Mg"], "null"),
            frame("JVASP-90002", ["Li", "Cl"], "unreadable"),
            frame("JVASP-90003", ["O", "Al"]),
            frame("JVASP-90004", ["N", "Ga"]),
        ]
        result = M.BASE.survey_records(rows, P, PINS, expected_records=len(rows))
        self.assertEqual(result["sourceRecords"], 5)
        self.assertEqual(result["knownPublicReferenceCandidatesExcluded"], 1)
        self.assertEqual(result["domainRecordsAfterReferenceExclusion"], 2)
        self.assertEqual(result["targetAvailabilityCounts"]["presentRecords"], 2)
        self.assertEqual(result["targetAvailabilityCounts"]["absentRecords"], 0)
        self.assertFalse(result["targetValuesUsedForMembershipOrReported"])
        self.assertFalse(result["scientificAdmission"])
        self.assertFalse(result["trainingPerformed"])
        self.assertNotIn("JVASP-90001", json.dumps(result))
        self.assertNotIn("JVASP-90002", json.dumps(result))

    def test_workflow_is_single_authorized_hosted_job_with_pinned_actions(self):
        workflow = (ROOT / ".github/workflows/broad-nonchalcogen-feasibility.yml").read_text(encoding="utf-8")
        self.assertIn("workflow_dispatch", workflow)
        self.assertIn("github.run_attempt == 1", workflow)
        self.assertIn("vars.HOSTED_EXECUTION_AUTHORIZED == 'true'", workflow)
        self.assertIn("runs-on: ubuntu-24.04", workflow)
        self.assertIn("contents: read", workflow)
        self.assertIn("actions/checkout@d23441a48e516b6c34aea4fa41551a30e30af803", workflow)
        self.assertIn("actions/upload-artifact@b7c566a772e6b6bfb58ed0dc250532a479d7789f", workflow)
        self.assertNotIn("pip install", workflow.lower())
        self.assertNotIn("self-hosted", workflow)
        self.assertNotIn("--seed", workflow)

    def test_preflight_report_is_bounded_json_and_hashes_all_declared_sources(self):
        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "report.json"
            with patch.object(M, "REPORT_PATH", output), patch.object(M.sys, "argv", ["driver", "--initialize-report"]):
                # base_report and write_report are intentionally independently bounded.
                report = M.base_report(P)
                self.assertEqual(report["sourceHashes"], {
                    path: __import__("hashlib").sha256((ROOT / path).read_bytes()).hexdigest()
                    for path in M.BASE.SOURCE_HASH_PATHS + M.SOURCE_HASH_PATHS
                })
                status = M.main()
            self.assertEqual(status, 0)
            retained = json.loads(output.read_text(encoding="utf-8"))
            self.assertEqual(retained["state"], "not-run")
            self.assertLessEqual(output.stat().st_size, P["bounds"]["reportBytes"])

    def test_mocked_main_reproduces_baseline_before_broad_counts_with_selected_pins(self):
        source_contract = M.BASE.dependencies(P, PINS)
        compressed = io.BytesIO()
        with zipfile.ZipFile(compressed, "w", compression=zipfile.ZIP_STORED) as archive:
            archive.writestr(PINS["source"]["archiveEntry"], b"[]")
        payload = compressed.getvalue()
        broad_result = {
            "knownPublicReferenceIDsInSnapshot": 28,
            "knownPublicReferenceCandidatesExcluded": 0,
            "domainRecordsAfterReferenceExclusion": 900,
            "domainCompositionsAfterReferenceExclusion": 500,
            "domainChemistriesAfterReferenceExclusion": 200,
            "membershipSHA256": "1" * 64,
            "chemistryRoleCounts": {},
            "targetAvailabilityCounts": {"presentRecords": 900, "absentRecords": 0},
            "targetValuesUsedForMembershipOrReported": False,
            "trainingPerformed": False,
            "scientificAdmission": False,
            "actualPrototypeAudit": {"state": "unresolved-not-run", "overlaps": None},
            "arbitraryStructuralEquivalence": {"state": "unresolved-not-run", "overlaps": None},
        }
        approved_profile = dict(PINS["python"], imageVersion="20261122.23.1")
        selected_pins = dict(PINS)
        selected_pins["python"] = approved_profile

        def acquire(source, destination):
            destination.write_bytes(payload)
            return {"bytes": len(payload), "sha256": P["source"]["archiveSHA256"],
                    "publisherMD5": source["md5"], "sha256State": "matches-reviewed-pin"}

        with tempfile.TemporaryDirectory() as directory:
            output = Path(directory) / "report.json"
            with patch.object(M, "REPORT_PATH", output), \
                    patch.object(M.sys, "argv", ["broad_nonchalcogen_feasibility.py"]), \
                    patch.dict("os.environ", {
                        "HOSTED_EXECUTION_AUTHORIZED": "true", "GITHUB_RUN_ATTEMPT": "1",
                        "GITHUB_REPOSITORY": "wowo515151/crystal-developer", "GITHUB_SHA": "a" * 40,
                        "GITHUB_REF": "refs/heads/main", "GITHUB_RUN_ID": "123456789",
                    }), \
                    patch.object(M.BASE, "dependencies", return_value=source_contract) as dependencies, \
                    patch.object(M.BASE, "observed_python_profile", return_value=approved_profile), \
                    patch.object(M.BASE, "select_runtime_pins", return_value=(approved_profile, selected_pins)), \
                    patch.object(M.CONTROLLER, "assert_hosted") as hosted, \
                    patch.object(M.CONTROLLER, "source_identity") as identity, \
                    patch.object(M.CONTROLLER, "verify_metadata", return_value={"rights": "CC BY 4.0"}), \
                    patch.object(M.CONTROLLER, "acquire", side_effect=acquire), \
                    patch.object(M.BASE, "survey_records", side_effect=[baseline_result(), broad_result]) as survey:
                status = M.main()
            report = json.loads(output.read_text(encoding="utf-8"))

        self.assertEqual(status, 0, json.dumps(report, indent=2))
        self.assertEqual(dependencies.call_count, 2)
        self.assertEqual(survey.call_count, 2)
        self.assertEqual(survey.call_args_list[0].args[1], BASELINE)
        self.assertEqual(survey.call_args_list[1].args[1], P)
        self.assertEqual(survey.call_args_list[0].args[2]["python"]["imageVersion"], "20261122.23.1")
        self.assertEqual(survey.call_args_list[1].args[2]["python"]["imageVersion"], "20261122.23.1")
        hosted.assert_called_once_with(selected_pins)
        identity.assert_called_once_with(PINS["source"])
        self.assertEqual(report["state"], "succeeded-feasibility-only")
        self.assertEqual(report["originalEightElementReproduction"], {
            "records": 485, "compositions": 228, "chemistries": 61,
            "membershipSHA256": "8336e5ee19ec8c98bfac32cc91e1db45191a12404e665b44e263044b59bf0a81",
            "roleCounts": expected_baseline()["roleCounts"],
        })
        self.assertEqual(report["survey"]["domainRecordsAfterReferenceExclusion"], 900)
        self.assertTrue(report["cleanup"]["archivePayloadRemoved"])
        self.assertTrue(report["cleanup"]["temporaryDirectoryRemoved"])
        self.assertFalse(report["survey"]["targetValuesUsedForMembershipOrReported"])
        self.assertNotIn("JVASP-", json.dumps(report))


if __name__ == "__main__":
    unittest.main()
