"""Bounded reader/evaluator for stored Gaussian S/P MO coefficients.

This module only reads an existing Gaussian output. It never starts a
calculation. Unsupported shell families and ambiguous coefficient tables fail
closed instead of guessing a basis convention.
"""

from __future__ import annotations

import math
import re
from dataclasses import dataclass

BOHR_ANGSTROM = 0.529177210903
MAX_TEXT_BYTES = 8 * 1024 * 1024
MAX_ATOMS = 512
MAX_BASIS_FUNCTIONS = 2048
MAX_MOS = 2048
MAX_GRID_VOXELS = 1_000_000
ELEMENT_SYMBOLS = ("", "H", "He", "Li", "Be", "B", "C", "N", "O", "F", "Ne", "Na", "Mg", "Al", "Si", "P", "S", "Cl", "Ar", "K", "Ca", "Sc", "Ti", "V", "Cr", "Mn", "Fe", "Co", "Ni", "Cu", "Zn", "Ga", "Ge", "As", "Se", "Br", "Kr", "Rb", "Sr", "Y", "Zr", "Nb", "Mo", "Tc", "Ru", "Rh", "Pd", "Ag", "Cd", "In", "Sn", "Sb", "Te", "I", "Xe", "Cs", "Ba", "La", "Ce", "Pr", "Nd", "Pm", "Sm", "Eu", "Gd", "Tb", "Dy", "Ho", "Er", "Tm", "Yb", "Lu", "Hf", "Ta", "W", "Re", "Os", "Ir", "Pt", "Au", "Hg", "Tl", "Pb", "Bi", "Po", "At", "Rn", "Fr", "Ra", "Ac", "Th", "Pa", "U", "Np", "Pu", "Am", "Cm", "Bk", "Cf", "Es", "Fm", "Md", "No", "Lr", "Rf", "Db", "Sg", "Bh", "Hs", "Mt", "Ds", "Rg", "Cn", "Nh", "Fl", "Mc", "Lv", "Ts", "Og")


class GaussianOutputError(ValueError):
    """The stored Gaussian output is unsupported or incomplete."""


@dataclass(frozen=True)
class Atom:
    atomic_number: int
    position_angstrom: tuple[float, float, float]


@dataclass(frozen=True)
class Primitive:
    exponent: float
    coefficient: float


@dataclass(frozen=True)
class Shell:
    atom_index: int
    angular: str
    primitives: tuple[Primitive, ...]
    ao_indices: tuple[int, ...]


@dataclass(frozen=True)
class MolecularOrbital:
    source_index: int
    occupancy_marker: str
    eigenvalue_source_units: float
    coefficients: tuple[float, ...]


@dataclass(frozen=True)
class StoredCalculation:
    atoms: tuple[Atom, ...]
    shells: tuple[Shell, ...]
    orbitals: tuple[MolecularOrbital, ...]
    ao_labels: tuple[str, ...]
    source_basis_label: str
    source_route: str | None
    source_geometry_label: str
    source_coefficient_precision: str


_FLOAT = r"[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[EeDd][+-]?\d+)?"


def _number(token: str) -> float:
    value = float(token.replace("D", "E").replace("d", "e"))
    if not math.isfinite(value):
        raise GaussianOutputError("Gaussian output contains a non-finite number.")
    return value


def _tokens(line: str) -> list[str]:
    return line.strip().split()


def _input_geometry(lines: list[str], before: int) -> tuple[Atom, ...]:
    candidates = [i for i, line in enumerate(lines[:before]) if "Input orientation:" in line]
    if not candidates:
        raise GaussianOutputError("No source Input orientation precedes the selected MO table.")
    start = candidates[-1]
    separator = start + 1
    while separator < before and not re.match(r"\s*-{5,}\s*$", lines[separator]):
        separator += 1
    separator += 1
    while separator < before and not re.match(r"\s*-{5,}\s*$", lines[separator]):
        separator += 1
    separator += 1
    atoms: list[Atom] = []
    for line in lines[separator:before]:
        if re.match(r"\s*-{5,}\s*$", line):
            break
        match = re.match(r"\s*(\d+)\s+(\d+)\s+\d+\s+(" + _FLOAT + r")\s+(" + _FLOAT + r")\s+(" + _FLOAT + r")\s*$", line)
        if not match:
            if atoms:
                raise GaussianOutputError("Source Input orientation rows are malformed.")
            continue
        number = int(match.group(2))
        if not 1 <= number <= 118:
            raise GaussianOutputError("Source Input orientation has an invalid element.")
        atoms.append(Atom(number, tuple(_number(match.group(i)) for i in (3, 4, 5))))
        if len(atoms) > MAX_ATOMS:
            raise GaussianOutputError("Source geometry exceeds the atom limit.")
    if not atoms:
        raise GaussianOutputError("Source Input orientation has no atoms.")
    return tuple(atoms)


def _parse_basis(lines: list[str], before: int, atom_count: int) -> tuple[tuple[Shell, ...], tuple[str, ...], str]:
    markers = [i for i, line in enumerate(lines[:before]) if "AO basis set in the form of general basis input (Overlap normalization)" in line]
    if not markers:
        raise GaussianOutputError("The source output does not contain a supported Gaussian AO basis block.")
    marker = markers[-1]
    basis_line = next((line.strip() for line in reversed(lines[:marker]) if line.strip().startswith("Standard basis:")), "Gaussian basis (label not found)")
    shells: list[Shell] = []
    ao_labels: list[str] = []
    cursor = marker + 1
    expected_atom = 1
    while expected_atom <= atom_count:
        while cursor < before and not re.match(r"\s*\d+\s+0\s*$", lines[cursor]):
            cursor += 1
        if cursor >= before:
            raise GaussianOutputError("The Gaussian AO basis block ended before all geometry atoms.")
        atom_index = int(_tokens(lines[cursor])[0])
        if atom_index != expected_atom:
            raise GaussianOutputError("Gaussian AO atom blocks are not sequential.")
        cursor += 1
        shell_number = 0
        saw_shell = False
        while cursor < before:
            line = lines[cursor]
            if re.match(r"\s*\*{4,}\s*$", line):
                cursor += 1
                break
            parts = _tokens(line)
            if len(parts) >= 4 and parts[0].upper() in {"S", "P", "SP", "D", "F", "G", "H", "I"}:
                angular = parts[0].upper()
                if angular not in {"S", "P"}:
                    raise GaussianOutputError(f"Gaussian {angular} shells are not supported by this reviewed S/P evaluator.")
                primitive_count = int(parts[1])
                scale = _number(parts[2])
                if primitive_count < 1 or primitive_count > 64 or scale == 0:
                    raise GaussianOutputError("Gaussian shell primitive count or scale is unsupported.")
                primitive_rows: list[Primitive] = []
                cursor += 1
                for _ in range(primitive_count):
                    if cursor >= before:
                        raise GaussianOutputError("Gaussian shell primitives are truncated.")
                    row = _tokens(lines[cursor])
                    if len(row) != 2:
                        raise GaussianOutputError("Only single-contraction Gaussian S/P shells are supported.")
                    exponent, coefficient = _number(row[0]), _number(row[1]) * scale
                    if exponent <= 0:
                        raise GaussianOutputError("Gaussian primitive exponents must be positive.")
                    primitive_rows.append(Primitive(exponent, coefficient))
                    cursor += 1
                shell_number += 1
                if angular == "S":
                    indices = [len(ao_labels)]
                    ao_labels.append(f"{atom_index}:{shell_number}S")
                else:
                    indices = list(range(len(ao_labels), len(ao_labels) + 3))
                    ao_labels.extend((f"{atom_index}:{shell_number}PX", f"{atom_index}:{shell_number}PY", f"{atom_index}:{shell_number}PZ"))
                shells.append(Shell(atom_index - 1, angular, tuple(primitive_rows), tuple(indices)))
                saw_shell = True
                if len(ao_labels) > MAX_BASIS_FUNCTIONS:
                    raise GaussianOutputError("Gaussian basis exceeds the AO limit.")
                continue
            cursor += 1
        if not saw_shell:
            raise GaussianOutputError("Gaussian atom has no supported S/P shell.")
        expected_atom += 1
    return tuple(shells), tuple(ao_labels), basis_line


def _parse_orbitals(lines: list[str], start: int, atoms: tuple[Atom, ...], ao_labels: tuple[str, ...]) -> tuple[tuple[MolecularOrbital, ...], tuple[str, ...]]:
    ao_count = len(ao_labels)
    result: list[MolecularOrbital] = []
    source_ao_patterns: tuple[str, ...] | None = None
    cursor = start + 1
    while cursor < len(lines):
        eigen_line = next((i for i in range(cursor, len(lines)) if "Eigenvalues --" in lines[i]), None)
        if eigen_line is None:
            break
        if eigen_line < start + 2:
            cursor = eigen_line + 1
            continue
        columns = _tokens(lines[eigen_line - 2])
        occupations = _tokens(lines[eigen_line - 1])
        try:
            indices = [int(token) for token in columns]
        except ValueError:
            cursor = eigen_line + 1
            continue
        energies = [_number(token) for token in _tokens(lines[eigen_line].split("--", 1)[1])]
        if not indices or len(indices) != len(energies) or len(occupations) != len(indices) or any(tag not in {"O", "V"} for tag in occupations):
            cursor = eigen_line + 1
            continue
        coefficients = [[] for _ in indices]
        row_patterns: list[str] = []
        row_start = eigen_line + 1
        group_valid = True
        for row_index in range(1, ao_count + 1):
            line_index = row_start + row_index - 1
            if line_index >= len(lines):
                group_valid = False
                break
            tokens = _tokens(lines[line_index])
            if not tokens or not tokens[0].isdigit() or int(tokens[0]) != row_index or len(tokens) < len(indices) + 1:
                group_valid = False
                break
            try:
                values = [_number(token) for token in tokens[-len(indices):]]
            except (ValueError, GaussianOutputError):
                group_valid = False
                break
            labels = [token.upper() for token in tokens[:-len(indices)] if re.fullmatch(r"\d+[SP](?:[XYZ])?", token.upper())]
            if len(labels) != 1:
                group_valid = False
                break
            expected_label = ao_labels[row_index - 1].split(":", 1)[1]
            if labels[0] != expected_label:
                raise GaussianOutputError("Gaussian MO AO radial/angular labels do not match the expanded basis shell sequence.")
            row_patterns.append(labels[0])
            expected_center = int(ao_labels[row_index - 1].split(":", 1)[0])
            boundary = row_index == 1 or int(ao_labels[row_index - 2].split(":", 1)[0]) != expected_center
            label_position = tokens.index(labels[0])
            owner_tokens = tokens[1:label_position]
            if boundary:
                expected_symbol = ELEMENT_SYMBOLS[atoms[expected_center - 1].atomic_number]
                if len(owner_tokens) < 2 or not owner_tokens[0].isdigit() or owner_tokens[1].upper() != expected_symbol.upper():
                    raise GaussianOutputError("Gaussian MO AO center/element owner is missing or inconsistent with source geometry.")
                if int(owner_tokens[0]) != expected_center:
                    raise GaussianOutputError("Gaussian MO AO center index does not match basis shell ownership.")
            elif len(owner_tokens) >= 2 and owner_tokens[-1].upper() in ELEMENT_SYMBOLS[1:]:
                raise GaussianOutputError("Gaussian MO AO center marker appears on an unexpected basis row.")
            for column, value in enumerate(values):
                coefficients[column].append(value)
        if not group_valid:
            break
        if source_ao_patterns is None:
            source_ao_patterns = tuple(row_patterns)
        elif tuple(row_patterns) != source_ao_patterns:
            raise GaussianOutputError("Gaussian MO coefficient blocks disagree on AO row labels/order.")
        if len(result) + len(indices) > MAX_MOS:
            raise GaussianOutputError("Gaussian MO table exceeds the orbital limit.")
        for column, source_index in enumerate(indices):
            result.append(MolecularOrbital(source_index, occupations[column], energies[column], tuple(coefficients[column])))
        cursor = row_start + ao_count
    if not result:
        raise GaussianOutputError("The selected Gaussian output section has no MO coefficient blocks.")
    if len({orbital.source_index for orbital in result}) != len(result):
        raise GaussianOutputError("Gaussian MO source indices repeat within the selected coefficient section.")
    assert source_ao_patterns is not None
    return tuple(result), source_ao_patterns


def parse_stored_calculation(text: str) -> StoredCalculation:
    if not isinstance(text, str) or len(text.encode("utf-8")) > MAX_TEXT_BYTES:
        raise GaussianOutputError("Gaussian output is missing or exceeds the 8 MiB text limit.")
    lines = text.replace("\r\n", "\n").split("\n")
    markers = [i for i, line in enumerate(lines) if "Molecular Orbital Coefficients:" in line]
    if not markers:
        raise GaussianOutputError("Gaussian output has no stored MO coefficient table.")
    mo_marker = markers[-1]
    atoms = _input_geometry(lines, mo_marker)
    shells, ao_labels, basis_label = _parse_basis(lines, mo_marker, len(atoms))
    if len(ao_labels) > MAX_BASIS_FUNCTIONS:
        raise GaussianOutputError("Gaussian basis exceeds the AO limit.")
    expected_patterns = tuple(ao_label.split(":", 1)[1] for ao_label in ao_labels)
    # AO source labels bind the coefficient row ordering to the parsed basis
    # shell sequence; the numeric shell principal labels are retained below.
    orbitals, source_ao_patterns = _parse_orbitals(lines, mo_marker, atoms, ao_labels)
    # Bind source table rows to the S/P basis shell sequence rather than
    # trusting a same-sized but differently ordered coefficient array.
    if source_ao_patterns != expected_patterns:
        raise GaussianOutputError("Gaussian AO coefficient row labels do not match the parsed S/P shell ordering.")
    route = next((line.strip()[1:].strip() for line in reversed(lines[:mo_marker]) if re.match(r"\s*#(?:p|n|t)?\s+", line, re.I)), None)
    return StoredCalculation(atoms, shells, orbitals, ao_labels, basis_label, route,
                             "Input orientation preceding the selected stored MO table (source Angstrom coordinates)",
                             "source coefficient table printed to 5 decimal places")


def _primitive_normalization(exponent: float, angular: tuple[int, int, int]) -> float:
    # Normalized Cartesian primitive Gaussian. S/P only is accepted above.
    lx, ly, lz = angular
    double_factorial = lambda value: 1.0 if value <= 1 else math.prod(range(value, 0, -2))
    denominator = double_factorial(2 * lx - 1) * double_factorial(2 * ly - 1) * double_factorial(2 * lz - 1)
    numerator = (2 * exponent / math.pi) ** 1.5 * (4 * exponent) ** (lx + ly + lz)
    return math.sqrt(numerator / denominator)


def evaluate_orbital_grid(calculation: StoredCalculation, source_mo_index: int, *, spacing_bohr: float = 0.65,
                          margin_bohr: float = 4.5, max_dimension: int = 48,
                          max_voxels: int = 110_592) -> dict:
    """Evaluate one stored S/P MO on a bounded regular Bohr grid; no solver is called."""
    if not math.isfinite(spacing_bohr) or spacing_bohr <= 0 or not math.isfinite(margin_bohr) or margin_bohr <= 0:
        raise GaussianOutputError("Grid spacing and margin must be finite and positive.")
    if not 2 <= max_dimension <= 128 or not 8 <= max_voxels <= MAX_GRID_VOXELS:
        raise GaussianOutputError("Requested evaluation grid exceeds supported limits.")
    orbital = next((item for item in calculation.orbitals if item.source_index == source_mo_index), None)
    if orbital is None:
        raise GaussianOutputError("The selected source MO index is absent from this coefficient table.")
    centers = [tuple(value / BOHR_ANGSTROM for value in atom.position_angstrom) for atom in calculation.atoms]
    minima = [min(center[axis] for center in centers) - margin_bohr for axis in range(3)]
    maxima = [max(center[axis] for center in centers) + margin_bohr for axis in range(3)]
    spacing = max(spacing_bohr, max((maxima[axis] - minima[axis]) / (max_dimension - 1) for axis in range(3)))
    dimensions = [max(2, int(math.ceil((maxima[axis] - minima[axis]) / spacing)) + 1) for axis in range(3)]
    while math.prod(dimensions) > min(max_voxels, MAX_GRID_VOXELS):
        spacing *= 1.01
        dimensions = [max(2, int(math.ceil((maxima[axis] - minima[axis]) / spacing)) + 1) for axis in range(3)]
    axes = [[spacing if i == j else 0.0 for j in range(3)] for i in range(3)]
    values: list[float] = []
    # CUBE scalar data are serialized with z varying fastest. Keep the
    # in-memory flat field in that same order so the renderer's x*ny*nz +
    # y*nz + z indexing maps each value back to its evaluated coordinate.
    for ix in range(dimensions[0]):
        x = minima[0] + ix * spacing
        for iy in range(dimensions[1]):
            y = minima[1] + iy * spacing
            for iz in range(dimensions[2]):
                z = minima[2] + iz * spacing
                ao_values = [0.0] * len(calculation.ao_labels)
                for shell in calculation.shells:
                    cx, cy, cz = centers[shell.atom_index]
                    dx, dy, dz = x - cx, y - cy, z - cz
                    r2 = dx * dx + dy * dy + dz * dz
                    radial_s = 0.0
                    radial_p = 0.0
                    for primitive in shell.primitives:
                        common = primitive.coefficient * math.exp(-primitive.exponent * r2)
                        radial_s += common * _primitive_normalization(primitive.exponent, (0, 0, 0))
                        if shell.angular == "P":
                            radial_p += common * _primitive_normalization(primitive.exponent, (1, 0, 0))
                    ao_values[shell.ao_indices[0]] = radial_s if shell.angular == "S" else radial_p * dx
                    if shell.angular == "P":
                        ao_values[shell.ao_indices[1]] = radial_p * dy
                        ao_values[shell.ao_indices[2]] = radial_p * dz
                value = math.fsum(coefficient * basis_value for coefficient, basis_value in zip(orbital.coefficients, ao_values))
                if not math.isfinite(value):
                    raise GaussianOutputError("Stored MO evaluation produced a non-finite field value.")
                values.append(value)
    return {"sourceMoIndex": source_mo_index, "sourceOccupancyMarker": orbital.occupancy_marker,
            "sourceEigenvalue": orbital.eigenvalue_source_units, "sourceEnergyUnits": "Gaussian source convention (Hartree presumed only if separately verified)",
            "valueUnits": "bohr^-3/2", "valueUnitBasis": "derived from normalized Cartesian S/P primitives and source MO coefficients; source coefficients printed to 5 decimals",
            "sourceGeometry": "Input orientation preceding the selected MO table", "coordinateUnits": "bohr",
            "dimensions": dimensions, "originBohr": minima, "axesBohr": axes,
            "atoms": [{"atomicNumber": atom.atomic_number, "positionBohr": centers[index]} for index, atom in enumerate(calculation.atoms)],
            "values": values, "voxelCount": len(values)}


def cube_text(grid: dict, *, label: str) -> str:
    """Serialize a generated signed MO CUBE with its own source geometry and Bohr grid."""
    dims = grid["dimensions"]
    if len(dims) != 3 or math.prod(dims) != grid["voxelCount"] or grid["voxelCount"] > MAX_GRID_VOXELS:
        raise GaussianOutputError("Generated MO grid metadata does not match its scalar values.")
    if len(grid["atoms"]) > MAX_ATOMS or len(grid["values"]) != grid["voxelCount"]:
        raise GaussianOutputError("Generated MO geometry or values are invalid.")
    origin = grid["originBohr"]
    out = [f"{label} · stored Gaussian MO {grid['sourceMoIndex']}",
           "Signed molecular-orbital amplitude evaluated from stored S/P coefficients; no solver run",
           f"{len(grid['atoms'])} " + " ".join(f"{x:.10f}" for x in origin)]
    for count, axis in zip(dims, grid["axesBohr"]):
        out.append(f"{count} " + " ".join(f"{x:.10f}" for x in axis))
    for atom in grid["atoms"]:
        out.append(f"{atom['atomicNumber']} 0.000000 " + " ".join(f"{x:.10f}" for x in atom["positionBohr"]))
    values = grid["values"]
    for offset in range(0, len(values), 6):
        out.append(" ".join(f"{value:.8e}" for value in values[offset:offset + 6]))
    return "\n".join(out) + "\n"


def calculation_payload(calculation: StoredCalculation, *, source_item_id: str, source_output_sha256: str) -> dict:
    """Create a compact, source-bound inert payload for lazy per-MO evaluation."""
    if not re.fullmatch(r"[A-Za-z0-9._-]{1,80}", source_item_id):
        raise GaussianOutputError("ioChem-BD item ID is not a safe source identifier.")
    if not re.fullmatch(r"[a-f0-9]{64}", source_output_sha256):
        raise GaussianOutputError("Source Gaussian output SHA-256 is missing or invalid.")
    return {
        "schema": "crystal-developer.stored-gaussian-sp-mo.v1",
        "source": {"provider": "ioChem-BD PubChemDFT", "itemId": source_item_id,
                   "outputSHA256": source_output_sha256, "basis": calculation.source_basis_label,
                   "route": calculation.source_route, "geometryBinding": calculation.source_geometry_label,
                   "coefficientPrecision": calculation.source_coefficient_precision,
                   "calculationStage": "selected stored MO table; exact optimization step, not a later frequency geometry"},
        "coordinateUnits": "angstrom",
        "basisConvention": "Gaussian overlap-normalized Cartesian S/P shells; evaluated with normalized Cartesian primitives",
        "atoms": [{"atomicNumber": atom.atomic_number, "positionAngstrom": list(atom.position_angstrom)} for atom in calculation.atoms],
        "basisFunctions": len(calculation.ao_labels),
        "aoLabels": list(calculation.ao_labels),
        "shells": [{"atomIndex": shell.atom_index, "angular": shell.angular,
                    "aoIndices": list(shell.ao_indices),
                    "primitives": [{"exponent": primitive.exponent, "coefficient": primitive.coefficient}
                                   for primitive in shell.primitives]} for shell in calculation.shells],
        "molecularOrbitals": [{"sourceIndex": orbital.source_index,
                               "occupancyMarker": orbital.occupancy_marker,
                               "eigenvalueSourceUnits": orbital.eigenvalue_source_units,
                               "coefficients": list(orbital.coefficients)} for orbital in calculation.orbitals],
        "limits": {"maxAtoms": MAX_ATOMS, "maxBasisFunctions": MAX_BASIS_FUNCTIONS,
                   "maxMolecularOrbitals": MAX_MOS, "noSolver": True},
    }
