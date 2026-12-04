import importlib.util
import gzip
import json
import tempfile
import unittest
from pathlib import Path


SCRIPT = Path(__file__).parents[1] / "scripts" / "extract-cafes-molecular-samples.py"
SPEC = importlib.util.spec_from_file_location("cafes_extract", SCRIPT)
cafes = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(cafes)


class CafesMolecularExtractionTests(unittest.TestCase):
    def test_exact_metadata_bound_shard_url(self):
        self.assertEqual(
            cafes.validate_source_url(),
            ("https", "zenodo.org", 443),
        )
        self.assertEqual(
            cafes.SHARD_URL,
            "https://zenodo.org/api/records/23068308/files/dataset_part_01_of_05.h5/content",
        )

    def test_hill_formula_from_exact_atomic_counts(self):
        self.assertEqual(cafes.hill_formula([6, 1, 1, 1, 1]), "CH4")
        self.assertEqual(cafes.hill_formula([9, 1]), "FH")
        self.assertEqual(cafes.hill_formula([8, 8, 1, 1]), "H2O2")

    def test_sample_keys_are_one_molecule_and_one_frame(self):
        self.assertEqual(
            cafes.SAMPLE_PATTERN.fullmatch("qm9_000001:frame-000864").groups(),
            ("000001", "000864"),
        )
        for invalid in (
            "../qm9_000001:frame-000864",
            "qm9_000001/frame-000864",
            "qm9_1:frame-864",
            "qm9_000001:frame-000864/metadata",
        ):
            self.assertIsNone(cafes.SAMPLE_PATTERN.fullmatch(invalid))

    def test_extraction_limits_are_finite(self):
        self.assertEqual(cafes.MAX_MOLECULES, 100)
        self.assertEqual(cafes.MAX_RECORD_JSON_BYTES, 6 * 1024 * 1024)
        self.assertEqual(cafes.MAX_TOTAL_JSON_BYTES, 600 * 1024 * 1024)
        self.assertEqual(cafes.MAX_COMPRESSED_ARTIFACT_BYTES, 100_000_000)
        self.assertEqual(cafes.MAX_MANIFEST_JSON_BYTES, 1_000_000)
        self.assertEqual(
            cafes.MAX_SAMPLE_ARTIFACT_BYTES + cafes.MAX_MANIFEST_JSON_BYTES + 1,
            cafes.MAX_COMPRESSED_ARTIFACT_BYTES,
        )
        self.assertEqual(cafes.MAX_RAW_METADATA_BYTES, 500_000)
        self.assertEqual(cafes.MAX_ARRAY_VALUES, 50_000)

    def test_gzip_sample_record_is_deterministic_and_full_precision(self):
        record = {
            "sample_id": "qm9_000001:frame-000000",
            "C_HF_AO_rows_MO_columns": [[0.12345678901234566, -0.9876543210987654]],
            "source": {"shard_sha256": cafes.EXPECTED_SHA256},
        }
        raw_a, gzip_a = cafes.encode_sample_record(record)
        raw_b, gzip_b = cafes.encode_sample_record(record)
        self.assertEqual(gzip_a, gzip_b)
        self.assertEqual(json.loads(gzip.decompress(gzip_a)), record)
        self.assertEqual(gzip.decompress(gzip_a), raw_a)
        self.assertLessEqual(len(raw_a), cafes.MAX_RECORD_JSON_BYTES)

    def test_gzip_sample_record_rejects_nonfinite_values_and_oversize(self):
        with self.assertRaises(ValueError):
            cafes.encode_sample_record({"bad": float("nan")})
        cafes.MAX_RECORD_JSON_BYTES = 16
        try:
            with self.assertRaises(cafes.SampleUnsupported):
                cafes.encode_sample_record({"payload": "x" * 100})
        finally:
            cafes.MAX_RECORD_JSON_BYTES = 6 * 1024 * 1024

    def test_manifest_respects_combined_artifact_budget(self):
        prior = cafes.TOTAL_COMPRESSED_RECORD_BYTES
        try:
            with tempfile.TemporaryDirectory() as directory:
                path = Path(directory) / "report.json"
                cafes.TOTAL_COMPRESSED_RECORD_BYTES = cafes.MAX_SAMPLE_ARTIFACT_BYTES
                written = cafes.write_manifest(path, {"status": "bounded"})
                self.assertLessEqual(
                    cafes.TOTAL_COMPRESSED_RECORD_BYTES + written,
                    cafes.MAX_COMPRESSED_ARTIFACT_BYTES,
                )
                cafes.TOTAL_COMPRESSED_RECORD_BYTES = cafes.MAX_COMPRESSED_ARTIFACT_BYTES - 2
                with self.assertRaises(cafes.ProbeError):
                    cafes.write_manifest(path, {"status": "bounded"})
        finally:
            cafes.TOTAL_COMPRESSED_RECORD_BYTES = prior


if __name__ == "__main__":
    unittest.main()
