"""Pure stdlib guards for the bounded public source-expansion probe."""

import importlib.util
import gzip
import io
from pathlib import Path
import unittest
from unittest.mock import patch


SCRIPT = Path(__file__).resolve().parents[1] / "scripts" / "probe-source-expansion.py"
SPEC = importlib.util.spec_from_file_location("source_expansion_probe", SCRIPT)
probe = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(probe)


class CubeHeaderTests(unittest.TestCase):
    def test_header_records_geometry_without_reading_field_values(self):
        prefix = (b"cube test\norbital projector\n4 0.0 0.1 0.2\n"
                  b"2 0.5 0.0 0.0\n3 0.0 0.5 0.0\n4 0.0 0.0 0.5\n"
                  b"28 28 0.0 0.0 0.0\n8 8 0.5 0.5 0.5\n"
                  b"28 28 1.0 1.0 1.0\n8 8 1.5 1.5 1.5\n")
        parsed = probe.parse_cube_header(prefix)
        self.assertEqual(parsed["atom_count"], 4)
        self.assertEqual(parsed["grid_shape"], [2, 3, 4])
        self.assertEqual(parsed["header_spatial_units_signal"], "bohr")
        self.assertEqual(len(parsed["atoms"]), 4)

    def test_negative_atom_count_is_not_misread_as_a_unit_flag(self):
        prefix = (b"cube test\nsecond\n-1 0 0 0\n1 1 0 0\n1 0 1 0\n1 0 0 1\n"
                  b"8 8 0 0 0\n")
        parsed = probe.parse_cube_header(prefix)
        self.assertEqual(parsed["signed_atom_count"], -1)
        self.assertEqual(parsed["header_spatial_units_signal"], "bohr")

    def test_negative_first_grid_count_is_exposed_as_angstrom_signal(self):
        prefix = (b"cube test\nsecond\n1 0 0 0\n-2 0.5 0 0\n2 0 0.5 0\n2 0 0 0.5\n"
                  b"8 8 0 0 0\n")
        parsed = probe.parse_cube_header(prefix)
        self.assertEqual(parsed["grid_shape"], [2, 2, 2])
        self.assertEqual(parsed["header_spatial_units_signal"], "angstrom")

    def test_truncated_header_is_rejected(self):
        with self.assertRaises(probe.ProbeError):
            probe.parse_cube_header(b"only one line\n")

    def test_header_sample_stops_after_ten_atom_rows_without_reading_values(self):
        rows = [b"10 10 0.0 0.0 0.0\n" for _ in range(12)]
        data = (b"cube test\norbital\n12 0 0 0\n4 0.5 0 0\n"
                b"5 0 0.5 0\n6 0 0 0.5\n" + b"".join(rows)
                + b"1.25 2.50 3.75\n")
        stream = io.BytesIO(data)
        sample = probe.read_cube_header_sample(stream)
        self.assertEqual(sample["declared_atom_count"], 12)
        self.assertEqual(sample["atom_rows_sampled"], 10)
        self.assertFalse(sample["atom_rows_sample_complete"])
        self.assertFalse(sample["scalar_values_read"])
        self.assertEqual(stream.readline(), rows[10])

    def test_full_summary_keeps_bounded_exact_samples_and_discards_them_from_summary(self):
        data = (b"cube test\nWannier90\n1 0 0 0\n2 1 0.5 0.25\n"
                b"2 0.5 1 0.25\n2 0.25 0.5 1\n"
                b"28 28 0 0 0\n"
                b"-4 -3 -2 -1 0 1 2 3\n")
        summary, sampled = probe.read_full_cube_summary(io.BytesIO(data))
        self.assertEqual(summary["status"], "selected_cube_values_verified")
        self.assertEqual(summary["values_parsed"], 8)
        self.assertEqual(summary["negative_count"], 4)
        self.assertEqual(summary["positive_count"], 3)
        self.assertEqual(summary["zero_count"], 1)
        self.assertEqual(sampled, [-4, -3, -2, -1, 0, 1, 2, 3])
        self.assertEqual(summary["display_grid"]["voxel_count"], 8)
        self.assertFalse(summary["scalar_values_written_to_report"])
        self.assertEqual(summary["value_units"],
                         "as-deposited; no scalar unit stated by CUBE header/README")
        derived = probe.CUBE_STREAM_MODULE.display_cube_gzip(
            summary, sampled, comment="NiO hosted stride sample")
        text = gzip.decompress(derived).decode("ascii")
        self.assertIn("2 1 0.5 0.25", text)
        self.assertIn("2 0.5 1 0.25", text)
        self.assertIn("2 0.25 0.5 1", text)
        self.assertTrue(text.endswith("-4 -3 -2 -1 0 1\n2 3\n"))
        coarse_summary, coarse_values = probe.read_full_cube_summary(io.BytesIO(data), max_display_dim=1)
        coarse_text = gzip.decompress(probe.CUBE_STREAM_MODULE.display_cube_gzip(
            coarse_summary, coarse_values, comment="NiO coarse exact sample")).decode("ascii")
        self.assertEqual(coarse_values, [-4])
        self.assertEqual(coarse_summary["display_grid"]["axis_stride"], [2, 2, 2])
        self.assertIn("1 2 1 0.5", coarse_text)
        self.assertIn("1 1 2 0.5", coarse_text)
        self.assertIn("1 0.5 1 2", coarse_text)
        self.assertTrue(coarse_text.endswith("-4\n"))


class ArchiveMemberClassificationTests(unittest.TestCase):
    def test_only_allowlisted_binary_fields_are_called_scientific(self):
        self.assertEqual(probe.classify_member("field/result.npz"), "numpy_npz_container")
        self.assertEqual(probe.classify_member("field/orbital.cube"), "gaussian_cube")
        self.assertEqual(probe.classify_member("field/opaque.dat"), "unknown")

    def test_code_or_notebook_member_is_never_classified_as_field(self):
        self.assertEqual(probe.classify_member("scripts/parse.py"), "code_or_executable")
        self.assertEqual(probe.classify_member("analysis/report.ipynb"), "code_or_executable")

    def test_workflow_exposes_canonical_nio_mode(self):
        self.assertIn("nio_header", probe.VALID_MODES)
        self.assertIn("nio_field_summary", probe.VALID_MODES)
        self.assertNotIn("niO_header", probe.VALID_MODES)

    def test_only_primary_cc_by_rights_pass_reuse_gate(self):
        self.assertTrue(probe.licensed_ccby({"metadata": {"rights": [
            {"id": "cc-by-4.0"},
        ]}}))
        self.assertFalse(probe.licensed_ccby({"metadata": {"rights": [
            {"id": "info:eu-repo/semantics/openAccess"},
        ]}}))


class RequestRangeGuardTests(unittest.TestCase):
    class Response:
        def __init__(self, status, headers, body=b"payload"):
            self.status = status
            self.headers = headers
            self.body = body
            self.read_calls = 0

        def __enter__(self):
            return self

        def __exit__(self, *_):
            return False

        def geturl(self):
            return "https://archive.materialscloud.org/test"

        def read(self, amount):
            self.read_calls += 1
            return self.body[:amount]

    def test_ignored_range_never_reads_response_body(self):
        response = self.Response(200, {"Content-Length": "999999999"})
        with patch.object(probe.OPENER, "open", return_value=response):
            meta, body = probe.request(
                "https://archive.materialscloud.org/test",
                headers={"Range": "bytes=0-3"}, body_limit=4,
                expected_range=(0, 3, 100),
                allowed_origins=("https://archive.materialscloud.org",),
            )
        self.assertEqual(meta["range_guard"], "body_not_read_unless_exact_206_content_range")
        self.assertEqual(body, b"")
        self.assertEqual(response.read_calls, 0)

    def test_exact_range_reads_only_the_requested_small_prefix(self):
        response = self.Response(206, {
            "Content-Length": "4", "Content-Range": "bytes 0-3/100",
        }, b"abcd")
        with patch.object(probe.OPENER, "open", return_value=response):
            meta, body = probe.request(
                "https://archive.materialscloud.org/test",
                headers={"Range": "bytes=0-3"}, body_limit=4,
                expected_range=(0, 3, 100),
                allowed_origins=("https://archive.materialscloud.org",),
            )
        self.assertEqual(meta["status"], 206)
        self.assertEqual(body, b"abcd")
        self.assertEqual(response.read_calls, 1)


class AuthorizationTests(unittest.TestCase):
    def test_hosted_manual_main_and_explicit_variable_are_required(self):
        required = {
            "GITHUB_ACTIONS": "true",
            "GITHUB_EVENT_NAME": "workflow_dispatch",
            "GITHUB_REPOSITORY": probe.REPOSITORY,
            "GITHUB_REF": probe.RUNNER_REF,
            "HOSTED_EXECUTION_AUTHORIZED": "true",
        }
        with patch.dict("os.environ", required, clear=True):
            self.assertTrue(probe.authorized()["passed"])
        with patch.dict("os.environ", {**required, "GITHUB_EVENT_NAME": "push"}, clear=True):
            self.assertFalse(probe.authorized()["passed"])


if __name__ == "__main__":
    unittest.main()
