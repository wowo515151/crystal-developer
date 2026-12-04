import importlib.util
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
        self.assertEqual(cafes.MAX_RECORD_JSON_BYTES, 1_000_000)
        self.assertEqual(cafes.MAX_TOTAL_JSON_BYTES, 100_000_000)
        self.assertLess(cafes.MAX_PARTIAL_RECORDS_BYTES, cafes.MAX_TOTAL_JSON_BYTES)
        self.assertEqual(cafes.MAX_RAW_METADATA_BYTES, 500_000)
        self.assertEqual(cafes.MAX_ARRAY_VALUES, 50_000)


if __name__ == "__main__":
    unittest.main()
