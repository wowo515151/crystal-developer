"""Pure standard-library checks for the hosted electronic-data parser."""

import importlib.util
from pathlib import Path
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / "electronic-pipeline" / "acquire.py"
SPEC = importlib.util.spec_from_file_location("electronic_acquire", SCRIPT)
acquire = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(acquire)
NIO_SCRIPT = Path(__file__).resolve().parents[1] / "electronic-pipeline" / "nio_acquisition.py"
NIO_SPEC = importlib.util.spec_from_file_location("nio_acquire", NIO_SCRIPT)
nio_acquire = importlib.util.module_from_spec(NIO_SPEC)
NIO_SPEC.loader.exec_module(nio_acquire)


class CubeOrderTests(unittest.TestCase):
    def test_iochem_density_fetch_uses_exact_bounded_ranges_and_stops_on_non_206(self):
        class DenyingProbe:
            def __init__(self):
                self.calls = []

            def request(self, url, **kwargs):
                self.calls.append((url, kwargs))
                return ({"status": 403, "url": {"origin": "https://iochem-bd.bsc.es",
                                                    "path": acquire.urlsplit(url).path},
                         "content_type": "text/plain", "content_length": "9", "elapsed_ms": 10}, b"")

        probe = DenyingProbe()
        budget = acquire.TransferBudget()
        with self.assertRaisesRegex(acquire.AcquisitionError, "density CUBE range 0-8388607") as caught:
            acquire.acquire_iochem_sample(probe, budget)
        self.assertEqual(len(probe.calls), 1)
        url, options = probe.calls[0]
        self.assertEqual(url, acquire.IOCHEM_CUBE_URL)
        self.assertEqual(options["headers"]["Range"], "bytes=0-8388607")
        self.assertEqual(options["expected_range"], (0, 8_388_607, acquire.IOCHEM_CUBE_BYTES))
        self.assertEqual(options["allowed_origins"], ("https://iochem-bd.bsc.es",))
        self.assertEqual(caught.exception.source_attempt["status"], 403)
        self.assertEqual(caught.exception.source_attempt["requestedRange"],
                         {"start": 0, "end": 8_388_607, "total": acquire.IOCHEM_CUBE_BYTES})
        self.assertEqual(budget.requests, 1)

    def test_non_cubic_stride_preserves_xyz_coordinates(self):
        dimensions = [5, 3, 2]
        stride = 2
        selected = []
        for flat_index in range(5 * 3 * 2):
            x, y, z = acquire.cube_voxel_coordinates(flat_index, dimensions)
            # Encode coordinates into the scalar so an axis permutation is
            # visible in the sampled values, not just the selected count.
            value = 100 * x + 10 * y + z
            if x % stride == 0 and y % stride == 0 and z % stride == 0:
                selected.append(value)
        self.assertEqual(selected, [0, 20, 200, 220, 400, 420])

    def test_cube_coordinate_bounds(self):
        self.assertEqual(acquire.cube_voxel_coordinates(29, [5, 3, 2]), (4, 2, 1))
        with self.assertRaises(ValueError):
            acquire.cube_voxel_coordinates(30, [5, 3, 2])

    def test_nio_lock_pins_one_field_and_unknown_units_policy(self):
        lock = nio_acquire._read_lock()
        dataset = lock["dataset"]
        field = dataset["fields"][0]
        self.assertEqual(dataset["providerId"], "materials-cloud-nio-spin-projectors")
        self.assertEqual(dataset["outputGridShape"], [54, 54, 54])
        self.assertEqual(dataset["axisStride"], [4, 4, 4])
        self.assertEqual(field["memberBytes"], 127292914)
        self.assertEqual(field["sourceGridShape"], [213, 213, 213])
        self.assertEqual(field["sourceAtomCount"], 572)
        self.assertIsNone(dataset["rawDeclaredScalarUnits"])
        self.assertTrue(dataset["unitsUnknown"])
        self.assertFalse(dataset["probabilityAllowed"])

    def test_materials_cloud_creator_names_use_the_invenio_person_object(self):
        names = nio_acquire._creator_names({"metadata": {"creators": [
            {"person_or_org": {"name": "Author One"}},
            {"name": "Author Two"},
            {"person_or_org": {}},
        ]}})
        self.assertEqual(names, ["Author One", "Author Two"])

    def test_unresolved_zero_atomic_number_is_never_guessed(self):
        parsed = {"atoms_bohr": [
            {"atomic_number": 0, "charge": 0.0, "position_bohr": [0.0, 0.0, 0.0]},
        ]}
        with self.assertRaisesRegex(acquire.AcquisitionError, "unresolved atomic number 0"):
            acquire.make_cube_and_geometry(b"", {}, parsed=parsed)

    def test_alumina_candidate_is_reported_as_excluded(self):
        excluded = acquire.EXCLUDED_DATASETS[0]
        self.assertEqual(excluded["candidateId"], "materials-cloud-alumina-neutral")
        self.assertEqual(excluded["atomCount"], 160)
        self.assertEqual(excluded["atomicNumberZeroCount"], 1)
        self.assertEqual(excluded["referenceAtomicNumberZeroCount"], 1)
        self.assertIn("omitted rather than mapped", excluded["reason"])

    def test_offset_positive_density_default_is_inside_displayed_range(self):
        minimum, maximum = 0.011402, 0.076585
        old_default = maximum * 0.05
        threshold = acquire.default_density_isovalue(minimum, maximum)
        self.assertLess(old_default, minimum)
        self.assertGreater(threshold, minimum)
        self.assertLess(threshold, maximum)


if __name__ == "__main__":
    unittest.main()
