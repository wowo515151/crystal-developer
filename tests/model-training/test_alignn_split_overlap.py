"""Synthetic stdlib fixtures for the metadata-only ALIGNN split ID audit."""
import importlib.util
import hashlib
import io
import json
from pathlib import Path
import tempfile
import unittest
import zipfile
from unittest.mock import patch


ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location("alignn_split", ROOT / "model-pipeline/alignn-split-overlap.py")
AUDIT = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(AUDIT)


class SplitSummaryTests(unittest.TestCase):
    def reject(self, raw, code):
        with self.assertRaisesRegex(AUDIT.INSPECTOR.InspectionError, code):
            AUDIT.summarize_splits(raw)

    def test_counts_hashes_intersections_and_no_raw_ids(self):
        raw = json.dumps({"id_train": ["JVASP-1", "JVASP-2", "JVASP-2"],
                          "id_val": ["JVASP-3", "JVASP-2"],
                          "id_test": ["JVASP-4"]}).encode()
        report = AUDIT.summarize_splits(raw)
        rendered = json.dumps(report)
        self.assertEqual(report["observedKeys"], ["id_train", "id_val", "id_test"])
        self.assertEqual(report["splits"]["id_train"]["count"], 3)
        self.assertEqual(report["splits"]["id_train"]["uniqueCount"], 2)
        self.assertEqual(report["splits"]["id_train"]["duplicateCount"], 1)
        self.assertEqual(report["pairwiseIntersectionCounts"]["id_train∩id_val"], 1)
        self.assertEqual(report["pairwiseIntersectionCounts"]["id_train∩id_test"], 0)
        self.assertEqual(report["unionCount"], 4)
        self.assertEqual(report["splits"]["id_train"]["orderedSHA256"], AUDIT._sha_ids(["JVASP-1", "JVASP-2", "JVASP-2"]))
        self.assertEqual(report["splits"]["id_train"]["sortedSetSHA256"], AUDIT._sha_ids(["JVASP-1", "JVASP-2"]))
        self.assertNotIn("JVASP-1", rendered)
        self.assertFalse(report["rawIdsRetained"])

    def test_invalid_shapes_keys_ids_duplicate_keys_and_nonfinite_values_reject(self):
        self.reject(b'{"id_train":[],"id_val":[],"id_test":[],"extra":[]}', "SPLIT_KEYS_UNRECOGNIZED")
        self.reject(b'{"id_train":"JVASP-1","id_val":[],"id_test":[]}', "SPLIT_ARRAY_INVALID")
        self.reject(b'{"id_train":["JVASP-0"],"id_val":[],"id_test":[]}', "SPLIT_ID_INVALID")
        self.reject(b'{"id_train":[],"id_train":[],"id_val":[],"id_test":[]}', "SPLIT_JSON_DUPLICATE_KEY")
        self.reject(b'{"id_train":[],"id_val":[],"id_test":[],"x":NaN}', "SPLIT_JSON_NONFINITE_NUMBER")
        self.reject(b'{', "SPLIT_JSON_INVALID")

    def test_split_array_count_is_bounded(self):
        AUDIT.MAX_IDS_PER_SPLIT = 1
        try:
            self.reject(b'{"id_train":["JVASP-1","JVASP-2"],"id_val":[],"id_test":[]}', "SPLIT_ARRAY_INVALID")
        finally:
            AUDIT.MAX_IDS_PER_SPLIT = 100_000


class SplitMemberTests(unittest.TestCase):
    def test_only_exact_bounded_split_member_is_read(self):
        raw = b'{"id_train":[],"id_val":[],"id_test":[]}'
        stream = io.BytesIO()
        with zipfile.ZipFile(stream, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            archive.writestr("jv_formation_energy_peratom_alignn/ids_train_val_test.json", raw)
            archive.writestr("opaque/checkpoint.pt", b"tensor payload stays unread")
        policy = {"modelArchive": {"idMember": "jv_formation_energy_peratom_alignn/ids_train_val_test.json",
                                   "idMemberBytes": len(raw)}}
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "synthetic.zip"
            path.write_bytes(stream.getvalue())
            member, metadata = AUDIT._read_split_member(path, policy)
        self.assertEqual(member, raw)
        self.assertEqual(metadata["archiveMembersRead"], 1)
        self.assertFalse(metadata["archiveMembersExtracted"])
        self.assertFalse(metadata["checkpointTensorsRead"])

    def test_missing_member_fails_closed(self):
        stream = io.BytesIO()
        with zipfile.ZipFile(stream, "w") as archive:
            archive.writestr("other.json", b"{}")
        policy = {"modelArchive": {"idMember": "expected.json", "idMemberBytes": 2}}
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "synthetic.zip"
            path.write_bytes(stream.getvalue())
            with self.assertRaisesRegex(AUDIT.INSPECTOR.InspectionError, "SPLIT_MEMBER_MISSING"):
                AUDIT._read_split_member(path, policy)

    def test_oversized_member_fails_closed(self):
        raw = b'{"id_train":[],"id_val":[],"id_test":[]}'
        stream = io.BytesIO()
        with zipfile.ZipFile(stream, "w") as archive:
            archive.writestr("ids.json", raw)
        policy = {"modelArchive": {"idMember": "ids.json", "idMemberBytes": len(raw)}}
        original_limit = AUDIT.MAX_ID_MEMBER_BYTES
        try:
            AUDIT.MAX_ID_MEMBER_BYTES = len(raw) - 1
            with tempfile.TemporaryDirectory() as directory:
                path = Path(directory) / "synthetic.zip"
                path.write_bytes(stream.getvalue())
                with self.assertRaisesRegex(AUDIT.INSPECTOR.InspectionError, "SPLIT_MEMBER_SIZE_LIMIT"):
                    AUDIT._read_split_member(path, policy)
        finally:
            AUDIT.MAX_ID_MEMBER_BYTES = original_limit

    def test_wrong_member_length_fails_closed(self):
        raw = b'{"id_train":[],"id_val":[],"id_test":[]}'
        stream = io.BytesIO()
        with zipfile.ZipFile(stream, "w") as archive:
            archive.writestr("ids.json", raw)
        policy = {"modelArchive": {"idMember": "ids.json", "idMemberBytes": len(raw) + 1}}
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "synthetic.zip"
            path.write_bytes(stream.getvalue())
            with self.assertRaisesRegex(AUDIT.INSPECTOR.InspectionError, "SPLIT_MEMBER_LENGTH_MISMATCH"):
                AUDIT._read_split_member(path, policy)


class HostedWorkflowTests(unittest.TestCase):
    def test_workflow_is_one_guarded_read_only_hosted_job_with_pinned_actions(self):
        workflow = (ROOT / ".github/workflows/alignn-split-overlap.yml").read_text(encoding="utf-8")
        self.assertIn("vars.HOSTED_EXECUTION_AUTHORIZED == 'true'", workflow)
        self.assertIn("runs-on: ubuntu-24.04", workflow)
        self.assertIn("permissions:\n      contents: read", workflow)
        self.assertIn("actions/checkout@d23441a48e516b6c34aea4fa41551a30e30af803", workflow)
        self.assertIn("actions/upload-artifact@b7c566a772e6b6bfb58ed0dc250532a479d7789f", workflow)
        self.assertNotIn("pip install", workflow.lower())
        self.assertNotIn("self-hosted", workflow)

    def test_mocked_main_audits_synthetic_archive_and_writes_bounded_report(self):
        archive_sha256 = "d80f5e067c0b0b0f569b8158ecfeeeb68472bebe2ceb27ff787dcfcc68948e20"
        raw_ids = json.dumps({"id_train": ["JVASP-8309", "JVASP-8310"],
                              "id_val": ["JVASP-8310"], "id_test": ["JVASP-8311"]},
                             separators=(",", ":")).encode("utf-8")
        stream = io.BytesIO()
        with zipfile.ZipFile(stream, "w", compression=zipfile.ZIP_DEFLATED) as archive:
            archive.writestr("jv_formation_energy_peratom_alignn/ids_train_val_test.json", raw_ids)
            archive.writestr("opaque/checkpoint.pt", b"tensor payload is not inspected")
        synthetic_archive = stream.getvalue()
        model = json.loads((ROOT / "model-pipeline/alignn-split-overlap-policy.json").read_text(encoding="utf-8"))
        model["modelArchive"]["idMemberBytes"] = len(raw_ids)

        def hosted(full_policy, report, workflow_ref):
            self.assertIn("hostProfile", full_policy)
            self.assertIn("modelArchive", full_policy)
            self.assertEqual(workflow_ref, AUDIT.WORKFLOW_REF)
            report["hostedRuntime"] = {"mocked": True}

        def acquire(full_model, destination):
            self.assertEqual(full_model["sha256"], archive_sha256)
            destination.write_bytes(synthetic_archive)
            return {"bytes": full_model["bytes"], "md5": full_model["md5"], "sha256": archive_sha256}

        real_sha256_file = AUDIT.INSPECTOR.sha256_file

        def sha256_file(path):
            if Path(path).name == "model.zip":
                return archive_sha256
            return real_sha256_file(path)

        with tempfile.TemporaryDirectory() as directory:
            temporary = Path(directory)
            policy_path = temporary / "policy.json"
            report_path = temporary / "report.json"
            policy_path.write_text(json.dumps(model), encoding="utf-8")
            with patch.object(AUDIT, "POLICY_PATH", policy_path), \
                    patch.object(AUDIT, "REPORT_PATH", report_path), \
                    patch.object(AUDIT, "sys") as mocked_sys, \
                    patch.object(AUDIT.INSPECTOR, "verify_hosted", side_effect=hosted) as verify_hosted, \
                    patch.object(AUDIT.INSPECTOR, "download_verified", side_effect=acquire) as download_verified, \
                    patch.object(AUDIT.INSPECTOR, "sha256_file", side_effect=sha256_file):
                mocked_sys.argv = ["alignn-split-overlap.py"]
                result = AUDIT.main()
            report = json.loads(report_path.read_text(encoding="utf-8"))

        self.assertEqual(result, 0)
        verify_hosted.assert_called_once()
        download_verified.assert_called_once()
        self.assertEqual(report["state"], "audited-unqualified")
        self.assertEqual(report["archive"]["sha256"], archive_sha256)
        self.assertEqual(report["splitAudit"]["pairwiseIntersectionCounts"]["id_train∩id_val"], 1)
        self.assertEqual(report["splitAudit"]["unionCount"], 3)
        self.assertNotIn("JVASP-8309", json.dumps(report))
        self.assertFalse(report["splitAudit"]["rawIdsRetained"])
        self.assertTrue(report["cleanup"]["archivePayloadRemoved"])
        self.assertTrue(report["cleanup"]["temporaryDirectoryRemoved"])
        expected_sources = set(AUDIT.INSPECTOR.SOURCE_HASH_PATHS)
        self.assertEqual(set(report["sourceHashes"]), expected_sources)
        self.assertTrue({"model-pipeline/alignn-split-overlap.py",
                         "model-pipeline/alignn-split-overlap-policy.json",
                         "tests/model-training/test_alignn_split_overlap.py",
                         ".github/workflows/alignn-split-overlap.yml"}.issubset(expected_sources))
        self.assertEqual(report["sourceHashes"], AUDIT.INSPECTOR.source_hashes())


if __name__ == "__main__":
    unittest.main()
