from __future__ import annotations

import importlib.util
import gzip
import hashlib
import pathlib
import sys
import unittest


MODULE_PATH = pathlib.Path(__file__).resolve().parents[1] / "electronic-pipeline" / "gaussian_stored_orbitals.py"
SPEC = importlib.util.spec_from_file_location("gaussian_stored_orbitals", MODULE_PATH)
assert SPEC and SPEC.loader
MODULE = importlib.util.module_from_spec(SPEC)
sys.modules[SPEC.name] = MODULE
SPEC.loader.exec_module(MODULE)


def gaussian_text(*, ao_rows: tuple[str, ...] | None = None, angular: str = "S") -> str:
    ao_rows = ao_rows or (
        "    1 1 H 1S  0.80000  0.10000  0.10000  0.10000",
        "    2   2PX 0.10000  0.80000  0.10000  0.10000",
        "    3   2PY 0.10000  0.10000  0.80000  0.10000",
        "    4   2PZ 0.10000  0.10000  0.10000  0.80000",
    )
    return "\n".join((
        " Standard basis: fixture S/P",
        "                           Input orientation:",
        " ---------------------------------------------------------------------",
        " Center     Atomic      Atomic             Coordinates (Angstroms)",
        " Number     Number       Type             X           Y           Z",
        " ---------------------------------------------------------------------",
        "      1          1           0        0.000000    0.000000    0.000000",
        " ---------------------------------------------------------------------",
        " AO basis set in the form of general basis input (Overlap normalization):",
        "      1 0",
        " S   1 1.00       0.000000000000",
        "       1.0000000000D+00  1.0000000000D+00",
        f" {angular}   1 1.00       0.000000000000" if angular != "S" else " P   1 1.00       0.000000000000",
        "       5.0000000000D-01  1.0000000000D+00",
        " ****",
        "     Molecular Orbital Coefficients:",
        "                            1         2         3         4",
        "                            O         V         V         V",
        "     Eigenvalues --    -0.50000   0.10000   0.20000   0.30000",
        *ao_rows,
        "",
    ))


def two_atom_gaussian_text(*, second_owner: int = 2) -> str:
    return "\n".join((
        " Standard basis: fixture S/P", "                           Input orientation:",
        " ---------------------------------------------------------------------", " Center Atomic Atomic Coordinates (Angstroms)",
        " Number Number Type X Y Z", " ---------------------------------------------------------------------",
        " 1 1 0 0.000000 0.000000 0.000000", " 2 2 0 1.000000 0.000000 0.000000",
        " ---------------------------------------------------------------------", " AO basis set in the form of general basis input (Overlap normalization):",
        " 1 0", " S 1 1.00 0.000000000000", " 1.0D+00 1.0D+00", " ****",
        " 2 0", " S 1 1.00 0.000000000000", " 1.0D+00 1.0D+00", " ****",
        " Molecular Orbital Coefficients:", " 1 2", " O V", " Eigenvalues -- -0.5 0.1",
        " 1 1 H 1S 0.8 0.1", f" 2 {second_owner} He 1S 0.1 0.8", "",
    ))


def oriented_gaussian_text() -> str:
    return "\n".join((
        " Standard basis: fixture S/P", "                           Input orientation:",
        " ---------------------------------------------------------------------", " Center Atomic Atomic Coordinates (Angstrom)",
        " Number Number Type X Y Z", " ---------------------------------------------------------------------",
        " 1 1 0 0.000000 0.000000 0.000000", " 2 2 0 1.058354421806 2.116708843612 3.175063265418",
        " ---------------------------------------------------------------------", " AO basis set in the form of general basis input (Overlap normalization):",
        " 1 0", " S 1 1.00 0.000000000000", " 1.0D+00 1.0D+00",
        " P 1 1.00 0.000000000000", " 5.0D-01 1.0D+00", " ****",
        " 2 0", " S 1 1.00 0.000000000000", " 1.0D+00 1.0D+00", " ****",
        " Molecular Orbital Coefficients:", " 1 2 3 4 5", " O V V V V", " Eigenvalues -- -0.5 0.1 0.2 0.3 0.4",
        " 1 1 H 1S 0 0 0 0 0", " 2 2PX 1 0 0 0 0", " 3 2PY 0 1 0 0 0",
        " 4 2PZ 0 0 1 0 0", " 5 2 He 1S 0 0 0 1 0", "",
    ))


class StoredGaussianOrbitalTests(unittest.TestCase):
    def test_staged_iochem_source_output_is_hash_pinned_and_parses_as_inert_data(self):
        repository = pathlib.Path(__file__).resolve().parents[1]
        source_path = repository / "electronic-pipeline" / "fixtures" / "iochem-bd" / "000010270.out.gz"
        compressed = source_path.read_bytes()
        self.assertEqual(len(compressed), 717_603)
        self.assertEqual(hashlib.sha256(compressed).hexdigest(),
                         "78c8210e29bd75d917a5b911cfa7d7de1a5ad6c2f50fbc9bc558306db4e0efaf")
        text = gzip.decompress(compressed)
        self.assertLessEqual(len(text), 8 * 1024 * 1024)
        calculation = MODULE.parse_stored_calculation(text.decode("ascii", errors="strict"))
        self.assertEqual(len(calculation.atoms), 39)
        self.assertEqual(len(calculation.ao_labels), 198)
        self.assertEqual(len(calculation.orbitals), 198)
        self.assertTrue(calculation.source_geometry_label.startswith("Input orientation preceding the selected stored MO table"))

    def test_parses_stored_coefficients_and_evaluates_bounded_signed_grid(self):
        calculation = MODULE.parse_stored_calculation(gaussian_text())
        self.assertEqual(len(calculation.atoms), 1)
        self.assertEqual(len(calculation.shells), 2)
        self.assertEqual(calculation.ao_labels[-3:], ("1:2PX", "1:2PY", "1:2PZ"))
        self.assertEqual([(mo.source_index, mo.occupancy_marker) for mo in calculation.orbitals],
                         [(1, "O"), (2, "V"), (3, "V"), (4, "V")])
        grid = MODULE.evaluate_orbital_grid(calculation, 1, spacing_bohr=0.8, margin_bohr=2.0,
                                            max_dimension=8, max_voxels=512)
        self.assertEqual(grid["coordinateUnits"], "bohr")
        self.assertEqual(grid["valueUnits"], "bohr^-3/2")
        self.assertLessEqual(grid["voxelCount"], 512)
        self.assertTrue(all(value == value and abs(value) < 1e6 for value in grid["values"]))
        self.assertGreater(max(grid["values"]), 0)
        cube = MODULE.cube_text(grid, label="source fixture")
        self.assertIn("Signed molecular-orbital amplitude", cube)
        self.assertEqual(sum(len(row.split()) for row in cube.splitlines()[7:]), grid["voxelCount"])

    def test_oriented_p_x_values_follow_z_fast_cube_order_on_non_cubic_grid(self):
        calculation = MODULE.parse_stored_calculation(oriented_gaussian_text())
        grid = MODULE.evaluate_orbital_grid(calculation, 1, spacing_bohr=0.5, margin_bohr=2.0,
                                            max_dimension=32, max_voxels=10_000)
        nx, ny, nz = grid["dimensions"]
        self.assertNotEqual(nx, ny); self.assertNotEqual(ny, nz); self.assertNotEqual(nx, nz)
        cube_lines = MODULE.cube_text(grid, label="oriented p-x fixture").splitlines()
        cube_values = [float(value) for row in cube_lines[6 + len(grid["atoms"]):] for value in row.split()]
        self.assertEqual(len(cube_values), nx * ny * nz)
        index = lambda ix, iy, iz: ix * ny * nz + iy * nz + iz
        spacing = grid["axesBohr"][0][0]
        iy = round(-grid["originBohr"][1] / spacing)
        iz = round(-grid["originBohr"][2] / spacing)
        center_x = round(-grid["originBohr"][0] / spacing)
        plus_x = cube_values[index(center_x + 1, iy, iz)]
        minus_x = cube_values[index(center_x - 1, iy, iz)]
        self.assertGreater(plus_x, 0)
        self.assertLess(minus_x, 0)
        old_x_fast_index = center_x + 1 + nx * (iy + ny * iz)
        self.assertLess(cube_values[old_x_fast_index], 0,
                        "the non-cubic fixture must distinguish the former x-fast transposition")

    def test_rejects_truncated_coefficient_table(self):
        text = gaussian_text(ao_rows=("    1 1 H 1S  0.80000  0.10000  0.10000  0.10000",))
        with self.assertRaisesRegex(MODULE.GaussianOutputError, "no MO coefficient blocks"):
            MODULE.parse_stored_calculation(text)

    def test_rejects_unreviewed_d_shell(self):
        text = gaussian_text(angular="D")
        with self.assertRaisesRegex(MODULE.GaussianOutputError, "D shells are not supported"):
            MODULE.parse_stored_calculation(text)

    def test_binds_explicit_ao_center_and_element_to_source_geometry(self):
        parsed = MODULE.parse_stored_calculation(two_atom_gaussian_text())
        self.assertEqual([atom.atomic_number for atom in parsed.atoms], [1, 2])
        with self.assertRaisesRegex(MODULE.GaussianOutputError, "AO center index"):
            MODULE.parse_stored_calculation(two_atom_gaussian_text(second_owner=1))

    def test_rejects_unlisted_source_orbital(self):
        calculation = MODULE.parse_stored_calculation(gaussian_text())
        with self.assertRaisesRegex(MODULE.GaussianOutputError, "source MO index is absent"):
            MODULE.evaluate_orbital_grid(calculation, 99)


if __name__ == "__main__":
    unittest.main()
