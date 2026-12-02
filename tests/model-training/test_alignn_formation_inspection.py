"""First-party safety tests for inert inspection of a synthetic ZIP only."""
import importlib.util
import io
import json
from pathlib import Path
import stat
import tempfile
import unittest
import zipfile


ROOT = Path(__file__).resolve().parents[2]
SPEC = importlib.util.spec_from_file_location("alignn_inspection", ROOT / "model-pipeline/alignn-formation-inspection.py")
INSPECTOR = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(INSPECTOR)


def synthetic_zip(members):
    stream = io.BytesIO()
    with zipfile.ZipFile(stream, "w", compression=zipfile.ZIP_DEFLATED) as archive:
        for name, payload in members:
            archive.writestr(name, payload)
    return stream.getvalue()


class InspectionSafetyTests(unittest.TestCase):
    def inspect(self, content):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "synthetic.zip"
            path.write_bytes(content)
            return INSPECTOR.inspect_archive(path)

    def test_config_projection_retains_only_allowlisted_metadata_and_hashes_ids(self):
        config = {
            "model": {"name": "alignn", "alignn_layers": 2, "gcn_layers": 4,
                      "atom_input_features": 92, "edge_input_features": 80,
                      "triplet_input_features": 40, "hidden_features": 256,
                      "output_features": 1, "unreviewed_value": "omit this"},
            "target": "formation_energy_peratom",
            "cutoff": 8.0,
            "train_ids": ["JVASP-1", "JVASP-2"],
            "test_id": "JVASP-3",
            "private_note": "must not appear in report",
            "optimizer_state": {"secret": "not serialized into projection"},
        }
        report = self.inspect(synthetic_zip([
            ("config.json", json.dumps(config).encode("utf-8")),
            ("best_model.pt", b"synthetic tensor payload that must not be read"),
        ]))
        rendered = json.dumps(report)
        metadata = report["configMetadata"][0]["metadata"]
        self.assertEqual(metadata["target"], "formation_energy_peratom")
        self.assertEqual(metadata["model"]["name"], "alignn")
        self.assertEqual(metadata["model"]["alignn_layers"], 2)
        self.assertEqual(metadata["model"]["atom_input_features"], 92)
        self.assertNotIn("unreviewed_value", metadata["model"])
        self.assertEqual(metadata["train_ids"]["count"], 2)
        self.assertFalse(metadata["train_ids"]["idsRetained"])
        self.assertEqual(metadata["test_id"]["count"], 1)
        self.assertNotIn("JVASP-1", rendered)
        self.assertNotIn("private_note", rendered)
        self.assertNotIn("optimizer_state", rendered)
        self.assertFalse(report["inspectionLimits"]["tensorPayloadsRead"])
        self.assertEqual(report["memberCount"], 2)

    def test_path_traversal_rejected(self):
        with self.assertRaisesRegex(INSPECTOR.InspectionError, "ARCHIVE_MEMBER_PATH_REJECTED"):
            self.inspect(synthetic_zip([("../escape", b"x")]))

    def test_absolute_and_windows_paths_rejected(self):
        for name in ("/absolute", "C:\\escape"):
            with self.subTest(name=name), self.assertRaises(INSPECTOR.InspectionError):
                self.inspect(synthetic_zip([(name, b"x")]))

    def test_symlink_member_rejected(self):
        stream = io.BytesIO()
        with zipfile.ZipFile(stream, "w") as archive:
            info = zipfile.ZipInfo("link")
            info.create_system = 3
            info.external_attr = (stat.S_IFLNK | 0o777) << 16
            archive.writestr(info, "target")
        with self.assertRaisesRegex(INSPECTOR.InspectionError, "ARCHIVE_SYMLINK_REJECTED"):
            self.inspect(stream.getvalue())

    def test_duplicate_json_keys_rejected(self):
        with self.assertRaisesRegex(INSPECTOR.InspectionError, "CONFIG_DUPLICATE_KEY"):
            self.inspect(synthetic_zip([("config.json", b'{"target":"a","target":"b"}')]))

    def test_nonfinite_config_value_rejected(self):
        with self.assertRaisesRegex(INSPECTOR.InspectionError, "CONFIG_NONFINITE_NUMBER"):
            self.inspect(synthetic_zip([("config.json", b'{"cutoff":NaN}')]))

    def test_oversized_config_rejected_before_read(self):
        content = synthetic_zip([("config.json", b" " * (INSPECTOR.MAX_CONFIG_BYTES + 1))])
        with self.assertRaisesRegex(INSPECTOR.InspectionError, "CONFIG_SIZE_LIMIT"):
            self.inspect(content)

    def test_config_inventory_does_not_read_weight_members(self):
        content = synthetic_zip([
            ("config.json", b'{"target_name":"formation_energy_peratom"}'),
            ("checkpoint.bin", b"untrusted opaque payload" * 100),
        ])
        report = self.inspect(content)
        self.assertEqual(report["memberCount"], 2)
        self.assertEqual(len(report["configMetadata"]), 1)
        self.assertEqual(report["configMetadata"][0]["metadata"]["target_name"], "formation_energy_peratom")

    def test_redirect_guard_rejects_http_and_wrong_file_path(self):
        self.assertFalse(INSPECTOR.redirect_allowed("http://ndownloader.figshare.com/files/31458679"))
        self.assertFalse(INSPECTOR.redirect_allowed("https://bucket.r2.cloudflarestorage.com/figshare-com-storage/1/other.zip"))

    def test_scoped_host_profile_accepts_observed_and_rejects_drift(self):
        policy = json.loads((ROOT / "model-pipeline/alignn-formation-inspection-policy.json").read_text(encoding="utf-8"))
        expected = policy["hostProfile"]
        INSPECTOR.verify_host_profile(expected, dict(expected))
        changed = dict(expected, imageVersion="20261129.29.1")
        with self.assertRaisesRegex(INSPECTOR.InspectionError, "INTERPRETER_PIN_MISMATCH"):
            INSPECTOR.verify_host_profile(expected, changed)

    def test_host_context_is_bound_to_each_reviewed_workflow_and_first_attempt(self):
        env = {
            "GITHUB_ACTIONS": "true", "RUNNER_ENVIRONMENT": "github-hosted", "RUNNER_OS": "Linux",
            "RUNNER_ARCH": "X64", "GITHUB_REPOSITORY": "wowo515151/crystal-developer",
            "GITHUB_EVENT_NAME": "workflow_dispatch", "GITHUB_REF": "refs/heads/main",
            "GITHUB_WORKFLOW_REF": INSPECTOR.FOLLOWUP_WORKFLOW_REF,
            "HOSTED_EXECUTION_AUTHORIZED": "true", "GITHUB_RUN_ATTEMPT": "1",
            "GITHUB_SHA": "a" * 40,
        }
        INSPECTOR.check_hosted_context(env, INSPECTOR.FOLLOWUP_WORKFLOW_REF)
        for changed in ({**env, "GITHUB_RUN_ATTEMPT": "2"},
                        {**env, "GITHUB_WORKFLOW_REF": INSPECTOR.INSPECTION_WORKFLOW_REF},
                        {**env, "HOSTED_EXECUTION_AUTHORIZED": "false"}):
            with self.subTest(changed=changed), self.assertRaises(INSPECTOR.InspectionError):
                INSPECTOR.check_hosted_context(changed, INSPECTOR.FOLLOWUP_WORKFLOW_REF)
        with self.assertRaisesRegex(INSPECTOR.InspectionError, "WORKFLOW_REF_NOT_REVIEWED"):
            INSPECTOR.check_hosted_context(env, "wowo515151/crystal-developer/.github/workflows/other.yml@refs/heads/main")

    def test_report_declares_all_source_hashes_and_attribution(self):
        policy = json.loads((ROOT / "model-pipeline/alignn-formation-inspection-policy.json").read_text(encoding="utf-8"))
        report = INSPECTOR.base_report(policy)
        self.assertEqual(set(report["sourceHashes"]), set(INSPECTOR.SOURCE_HASH_PATHS))
        self.assertTrue(all(len(digest) == 64 for digest in report["sourceHashes"].values()))
        self.assertIn("Kamal Choudhary", report["candidate"]["attribution"])
        self.assertEqual(report["candidate"]["articleDOI"], "10.6084/m9.figshare.17005681.v9")


if __name__ == "__main__":
    unittest.main()
