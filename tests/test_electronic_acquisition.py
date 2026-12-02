"""Pure standard-library checks for the hosted electronic-data parser."""

import importlib.util
from pathlib import Path
import unittest


SCRIPT = Path(__file__).resolve().parents[1] / "electronic-pipeline" / "acquire.py"
SPEC = importlib.util.spec_from_file_location("electronic_acquire", SCRIPT)
acquire = importlib.util.module_from_spec(SPEC)
SPEC.loader.exec_module(acquire)


class CubeOrderTests(unittest.TestCase):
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

    def test_zero_atomic_number_requires_exact_ordered_geometry_match(self):
        parsed = {"atoms_bohr": [
            {"atomic_number": 0, "charge": 0.0, "position_bohr": [0.0, 0.0, 0.0]},
            {"atomic_number": 8, "charge": 8.0,
             "position_bohr": [1.0 / acquire.BOHR_ANGSTROM, 0.0, 0.0]},
        ]}
        xyz = [
            {"atomic_number": 13, "position_angstrom": [0.0, 0.0, 0.0]},
            {"atomic_number": 8, "position_angstrom": [1.0, 0.0, 0.0]},
        ]
        evidence = acquire.compare_cube_geometry_reference(parsed, xyz, "reference.cube")
        self.assertEqual(parsed["atoms_bohr"][0]["atomic_number"], 0)
        self.assertTrue(evidence["coordinateOrderVerified"])
        self.assertEqual(evidence["mappedAtoms"], [{
            "atomIndex": 1, "sourceAtomicNumber": 0, "mappedAtomicNumber": 13,
        }])
        wrong_order = [xyz[1], xyz[0]]
        with self.assertRaises(acquire.AcquisitionError):
            acquire.compare_cube_geometry_reference({"atoms_bohr": [dict(a) for a in [
                {"atomic_number": 0, "charge": 0.0, "position_bohr": [0.0, 0.0, 0.0]},
                {"atomic_number": 8, "charge": 8.0,
                 "position_bohr": [1.0 / acquire.BOHR_ANGSTROM, 0.0, 0.0]},
            ]]}, wrong_order, "reference.cube")


if __name__ == "__main__":
    unittest.main()
