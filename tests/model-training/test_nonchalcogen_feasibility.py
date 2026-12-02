"""Synthetic stdlib-only checks for the prospective JARVIS domain feasibility audit."""
import importlib.util
import hashlib
import io
import json
import os
from pathlib import Path
import tempfile
import unittest
import zipfile
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location("nonchalc_feasibility", ROOT / "model-pipeline/nonchalcogen_feasibility.py")
M = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(M)
P = M.load_policy()
PINS = json.loads((ROOT / "data-pipeline/reviewed-pins.json").read_bytes())


class UnreadableTarget:
    def __repr__(self):
        raise AssertionError("target value was inspected")

    def __float__(self):
        raise AssertionError("target value was converted")

    def __bool__(self):
        raise AssertionError("target value was tested")


def frame(jid, elements, *, target="present", func="OptB88vdW", variant=0):
    record = {
        "jid": jid,
        "func": func,
        "spg_number": "225",
        "atoms": {
            "lattice_mat": [[4, 0, 0], [0, 4, 0], [0, 0, 4]],
            "elements": list(elements),
            "coords": [[(index + variant) / 17, 0, 0] for index in range(len(elements))],
            "cartesian": False,
            "props": [],
        },
    }
    if target == "present":
        record["formation_energy_peratom"] = UnreadableTarget()
    elif target == "null":
        record["formation_energy_peratom"] = None
    return record


def fixture_records():
    return [
        frame("JVASP-1002", ["Al", "Si"], target="present"),
        frame("JVASP-90001", ["Al", "Si"], target="absent", variant=1),
        frame("JVASP-90002", ["Al", "Mg"], target="absent"),
        frame("JVASP-90003", ["Ca", "Zn", "In"], target="null"),
        frame("JVASP-90004", ["O", "Al"]),
        frame("JVASP-90005", ["Ga", "N"]),
    ]


class PolicyAndSurveyTests(unittest.TestCase):
    def test_policy_freezes_domain_reference_exclusions_seed_widths_and_existing_minima(self):
        M.validate_policy(P)
        _, training, _, _, refs, assignment_source = M.dependencies(P, PINS)
        self.assertEqual(P["domain"]["elements"], ["Al", "Si", "Mg", "Ca", "Zn", "Ga", "In", "Sn"])
        self.assertEqual((P["domain"]["minimumDistinctElements"], P["domain"]["maximumDistinctElements"]), (2, 3))
        self.assertEqual(len(refs), 28)
        self.assertEqual(P["referenceExclusion"]["sha256"], M.PANELS.digest(sorted(refs)))
        self.assertEqual(P["assignment"]["seed"], "jarvis-v11-nonchalcogen-feasibility-20261202-1")
        self.assertEqual(assignment_source["assignment"]["axisWidths"], {"training": 5000, "selection": 2000, "calibration": 1500, "evaluation": 1500})
        self.assertEqual({role: P["minimumCompositions"][role] for role in M.ROLES}, training["minimumCompositions"])
        self.assertEqual(P["targetAvailability"]["field"], "formation_energy_peratom")
        self.assertIn("does not show every row was used", P["priorExposureDisclosure"]["wholeSourceTargetAggregates"])
        self.assertFalse(P["scienceLimits"]["freshUnseenPopulationClaim"])

    def test_runtime_profile_selects_both_reviewed_images_without_mutating_base_pins(self):
        original = json.dumps(PINS, sort_keys=True)
        for image_version in PINS["pythonIdentityObservation"]["acceptedImageVersions"]:
            observed = dict(PINS["python"], imageVersion=image_version)
            selected, selected_pins = M.select_runtime_pins(PINS, observed)
            self.assertEqual(selected, observed)
            self.assertIsNot(selected, PINS["python"])
            self.assertIsNot(selected_pins, PINS)
            self.assertEqual(selected_pins["python"], observed)
        self.assertEqual(json.dumps(PINS, sort_keys=True), original)

    def test_runtime_profile_rejects_unreviewed_or_changed_identity_fields(self):
        base = PINS["python"]
        for field, wrong in (
            ("imageVersion", "20261201.1.0"),
            ("binarySHA256", "0" * 64),
            ("version", "3.12.4"),
            ("implementation", "pypy"),
            ("cacheTag", "cpython-313"),
            ("imageOS", "ubuntu22"),
        ):
            with self.subTest(field=field):
                observed = dict(base, imageVersion="20261122.23.1")
                observed[field] = wrong
                with self.assertRaises(M.FeasibilityError) as found:
                    M.select_runtime_pins(PINS, observed)
                self.assertEqual(found.exception.code, "INTERPRETER_PIN_MISMATCH")
        changed_identity = json.loads(json.dumps(PINS))
        changed_identity["pythonIdentityObservation"]["sameBinary"] = False
        with self.assertRaisesRegex(M.FeasibilityError, "INTERPRETER_IDENTITY_EVIDENCE_MISMATCH"):
            M.select_runtime_pins(changed_identity, dict(base, imageVersion="20261122.23.1"))

    def test_runtime_profile_helper_rejects_invalid_candidate_list(self):
        invalid = json.loads(json.dumps(PINS))
        invalid["pythonIdentityObservation"]["acceptedImageVersions"] = ["20261122.23.1"]
        with self.assertRaisesRegex(M.FeasibilityError, "INTERPRETER_CANDIDATES_INVALID"):
            M.select_runtime_pins(invalid, dict(PINS["python"], imageVersion="20261122.23.1"))

    def test_survey_excludes_exact_reference_ids_and_old_chemistry_without_reading_values(self):
        rows = fixture_records()
        result = M.survey_records(rows, P, PINS, expected_records=len(rows))
        self.assertEqual(result["sourceRecords"], 6)
        self.assertEqual(result["knownPublicReferenceIDsInSnapshot"], 1)
        self.assertEqual(result["knownPublicReferenceCandidatesExcluded"], 1)
        self.assertEqual(result["candidateRecordsBeforeReferenceExclusion"], 4)
        self.assertEqual(result["candidateCompositionsBeforeReferenceExclusion"], 3)
        self.assertEqual(result["domainRecordsAfterReferenceExclusion"], 3)
        self.assertEqual(result["domainCompositionsAfterReferenceExclusion"], 3)
        self.assertEqual(result["domainChemistriesAfterReferenceExclusion"], 3)
        self.assertEqual(result["targetAvailabilityCounts"]["presentRecords"], 1)
        self.assertEqual(result["targetAvailabilityCounts"]["absentRecords"], 2)
        self.assertEqual(result["targetAvailabilityCounts"]["allVariantsPresentCompositions"], 1)
        self.assertEqual(result["targetAvailabilityCounts"]["compositionsWithMissingVariantKey"], 2)
        self.assertFalse(result["allRoleMinimumCompositionDiagnosticsMet"])
        self.assertFalse(result["targetValuesUsedForMembershipOrReported"])
        self.assertFalse(result["trainingPerformed"])
        self.assertEqual(result["actualPrototypeAudit"]["state"], "unresolved-not-run")
        rendered = json.dumps(result)
        for jid in ("JVASP-1002", "JVASP-90001", "JVASP-90002", "JVASP-90003"):
            self.assertNotIn(jid, rendered)

    def test_roles_and_membership_hash_are_deterministic_and_chemistry_grouped(self):
        rows = fixture_records()
        first = M.survey_records(rows, P, PINS, expected_records=len(rows))
        second = M.survey_records(rows, P, PINS, expected_records=len(rows))
        self.assertEqual(first["membershipSHA256"], second["membershipSHA256"])
        self.assertEqual(first["chemistryRoleCounts"], second["chemistryRoleCounts"])
        self.assertEqual(sum(first["chemistryRoleCounts"][r]["records"] for r in M.ROLES), 3)
        self.assertEqual(sum(first["chemistryRoleCounts"][r]["compositions"] for r in M.ROLES), 3)

    def test_default_source_count_is_pinned_and_never_seed_searched(self):
        with self.assertRaises(M.FeasibilityError) as found:
            M.survey_records([], P, PINS)
        self.assertEqual(found.exception.code, "PINNED_SOURCE_RECORD_COUNT_MISMATCH")
        for mutate in (
            lambda p: p["assignment"].update(seed="try-a-new-seed"),
            lambda p: p["domain"]["elements"].append("O"),
            lambda p: p["minimumCompositions"].update(training=1),
        ):
            changed = json.loads(json.dumps(P))
            mutate(changed)
            with self.assertRaisesRegex(M.FeasibilityError, "POLICY_SHA256_MISMATCH"):
                M.validate_policy(changed)


class HostedControllerIntegrationTests(unittest.TestCase):
    def test_workflow_is_single_guarded_hosted_metadata_run_with_pinned_actions(self):
        workflow = (ROOT / ".github/workflows/nonchalcogen-feasibility.yml").read_text(encoding="utf-8")
        self.assertIn("workflow_dispatch", workflow)
        self.assertIn("github.run_attempt == 1", workflow)
        self.assertIn("vars.HOSTED_EXECUTION_AUTHORIZED == 'true'", workflow)
        self.assertIn("runs-on: ubuntu-24.04", workflow)
        self.assertIn("permissions:\n      contents: read", workflow)
        self.assertIn("actions/checkout@d23441a48e516b6c34aea4fa41551a30e30af803", workflow)
        self.assertIn("actions/upload-artifact@b7c566a772e6b6bfb58ed0dc250532a479d7789f", workflow)
        self.assertNotIn("pip install", workflow.lower())
        self.assertNotIn("self-hosted", workflow)

    def test_main_uses_reviewed_source_flow_and_emits_only_bounded_counts(self):
        rows = fixture_records()[1:4] + [fixture_records()[4], fixture_records()[5]]
        # Serialize harmless synthetic values. The report must contain neither the values nor IDs.
        for index, row in enumerate(rows):
            if "formation_energy_peratom" in row:
                row["formation_energy_peratom"] = 7000.125 + index
        raw = json.dumps(rows, separators=(",", ":"), allow_nan=False).encode("utf-8")
        zipped = io.BytesIO()
        with zipfile.ZipFile(zipped, "w", compression=zipfile.ZIP_STORED) as archive:
            archive.writestr(PINS["source"]["archiveEntry"], raw)
        payload = zipped.getvalue()
        real_survey = M.survey_records
        real_dependencies = M.dependencies

        def small_survey(records, policy, pins):
            self.assertEqual(pins["python"]["imageVersion"], "20261122.23.1")
            return real_survey(records, policy, pins, expected_records=len(rows))

        def check_dependencies(policy, pins):
            self.assertEqual(pins["python"]["imageVersion"], "20261122.23.1")
            return real_dependencies(policy, pins)

        def check_hosted(pins):
            self.assertEqual(pins["python"]["imageVersion"], "20261122.23.1")

        def acquire(source, destination):
            destination.write_bytes(payload)
            return {"bytes": len(payload), "sha256": P["source"]["archiveSHA256"],
                    "publisherMD5": source["md5"], "sha256State": "matches-reviewed-pin"}

        with tempfile.TemporaryDirectory() as directory:
            report_path = Path(directory) / "report.json"
            with patch.object(M, "REPORT_PATH", report_path), \
                    patch.dict(os.environ, {"HOSTED_EXECUTION_AUTHORIZED": "true", "GITHUB_RUN_ATTEMPT": "1"}), \
                    patch.object(M, "sys") as mocked_sys, \
                    patch.object(M, "observed_python_profile", return_value=dict(PINS["python"], imageVersion="20261122.23.1")), \
                    patch.object(M, "dependencies", side_effect=check_dependencies), \
                    patch.object(M.CONTROLLER, "assert_hosted", side_effect=check_hosted) as hosted, \
                    patch.object(M.CONTROLLER, "source_identity") as identity, \
                    patch.object(M.CONTROLLER, "verify_metadata", return_value={"rights": "CC BY 4.0"}) as metadata, \
                    patch.object(M.CONTROLLER, "acquire", side_effect=acquire) as acquisition, \
                    patch.object(M, "survey_records", side_effect=small_survey):
                mocked_sys.argv = ["nonchalcogen_feasibility.py"]
                status = M.main()
            report = json.loads(report_path.read_text(encoding="utf-8"))

        self.assertEqual(status, 0, json.dumps(report, indent=2))
        hosted.assert_called_once()
        identity.assert_called_once()
        metadata.assert_called_once()
        acquisition.assert_called_once()
        self.assertEqual(report["state"], "succeeded-feasibility-only")
        self.assertEqual(report["hostedRuntime"]["baseProfile"]["imageVersion"], PINS["python"]["imageVersion"])
        self.assertEqual(report["hostedRuntime"]["selectedProfile"]["imageVersion"], "20261122.23.1")
        self.assertEqual(report["hostedRuntime"]["observedProfile"]["imageVersion"], "20261122.23.1")
        self.assertTrue(report["hostedRuntime"]["selectionEvidence"]["sameBinary"])
        self.assertTrue(report["cleanup"]["archivePayloadRemoved"])
        self.assertTrue(report["cleanup"]["temporaryDirectoryRemoved"])
        self.assertEqual(set(report["sourceHashes"]), set(M.SOURCE_HASH_PATHS))
        self.assertEqual(report["sourceHashes"], {
            path: hashlib.sha256((ROOT / path).read_bytes()).hexdigest()
            for path in M.SOURCE_HASH_PATHS
        })
        self.assertFalse(report["survey"]["targetValuesUsedForMembershipOrReported"])
        self.assertNotIn("JVASP-90001", json.dumps(report))
        self.assertNotIn("7000.125", json.dumps(report))
        self.assertEqual(report["survey"]["actualPrototypeAudit"]["state"], "unresolved-not-run")


if __name__ == "__main__":
    unittest.main()
