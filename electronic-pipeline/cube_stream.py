"""Bounded, exact-sample Gaussian CUBE reader shared by hosted workflows."""

from __future__ import annotations

import gzip
import hashlib
import json
import math
import struct
import tarfile
import zlib
from typing import Any


class CubeStreamError(RuntimeError):
    pass


def read_full_cube_summary(stream: Any, max_display_dim: int = 64) -> tuple[dict[str, Any], list[float]]:
    """Read a complete CUBE member once; retain only exact stride samples in memory."""
    digest = hashlib.sha256()
    bytes_read = 0
    atom_rows = []
    histogram: dict[int, int] = {}
    try:
        header_lines = []
        for _ in range(6):
            line = stream.readline(1024)
            if not line.endswith(b"\n"):
                raise CubeStreamError("fixed CUBE header is incomplete")
            digest.update(line)
            bytes_read += len(line)
            header_lines.append(line.decode("ascii", errors="strict").strip())
        atom_fields = header_lines[2].split()
        signed_atoms = int(atom_fields[0])
        origin = [float(value) for value in atom_fields[1:4]]
        grid_shape = []
        signed_grid_shape = []
        axes = []
        for line in header_lines[3:6]:
            fields = line.split()
            signed_grid_shape.append(int(fields[0]))
            grid_shape.append(abs(int(fields[0])))
            axes.append([float(value) for value in fields[1:4]])
        atom_count = abs(signed_atoms)
        if signed_atoms < 0:
            return ({"status": "unsupported_multidataset_cube_header",
                     "header_lines": header_lines[:6],
                     "declared_atom_count": atom_count,
                     "decompressed_member_bytes_read": bytes_read}, [])
        if atom_count < 1 or any(value < 1 for value in grid_shape):
            raise CubeStreamError("CUBE declared atom/grid count is invalid")
        for _ in range(atom_count):
            line = stream.readline(256)
            if not line.endswith(b"\n"):
                raise CubeStreamError("CUBE atom block is incomplete")
            digest.update(line)
            bytes_read += len(line)
            values = line.decode("ascii", errors="strict").split()
            if len(values) < 5:
                raise CubeStreamError("CUBE atom row is malformed")
            atomic_number = int(float(values[0]))
            row = {"atomic_number": atomic_number, "charge": float(values[1]),
                   "xyz": [float(value) for value in values[2:5]]}
            atom_rows.append(row)
            histogram[atomic_number] = histogram.get(atomic_number, 0) + 1
        voxel_count = math.prod(grid_shape)
        strides = [max(1, math.ceil(dimension / max_display_dim)) for dimension in grid_shape]
        display_shape = [math.ceil(dimension / stride)
                         for dimension, stride in zip(grid_shape, strides)]
        if math.prod(display_shape) > 300_000:
            raise CubeStreamError("bounded display sample exceeds 300,000 grid points")
        display_values: list[float] = []
        display_digest = hashlib.sha256()
        value_count = 0
        minimum = None
        maximum = None
        negative_count = 0
        positive_count = 0
        zero_count = 0
        for line in stream:
            digest.update(line)
            bytes_read += len(line)
            for token in line.split():
                try:
                    value = float(token.replace(b"D", b"E").replace(b"d", b"e"))
                except ValueError as exc:
                    raise CubeStreamError("CUBE scalar token is not a real number") from exc
                if not math.isfinite(value):
                    raise CubeStreamError("CUBE scalar field contains a non-finite value")
                flat_index = value_count
                value_count += 1
                minimum = value if minimum is None else min(minimum, value)
                maximum = value if maximum is None else max(maximum, value)
                if value < 0:
                    negative_count += 1
                elif value > 0:
                    positive_count += 1
                else:
                    zero_count += 1
                x = flat_index // (grid_shape[1] * grid_shape[2])
                y = (flat_index // grid_shape[2]) % grid_shape[1]
                z = flat_index % grid_shape[2]
                if x % strides[0] == 0 and y % strides[1] == 0 and z % strides[2] == 0:
                    display_values.append(value)
                    display_digest.update(struct.pack("<d", value))
                if value_count > voxel_count:
                    raise CubeStreamError("CUBE scalar count exceeds declared grid shape")
    except (tarfile.TarError, OSError, EOFError, zlib.error) as exc:
        return ({"status": "selected_cube_values_truncated",
                 "decompressed_member_bytes_read": bytes_read,
                 "values_parsed": locals().get("value_count", 0),
                 "parse_error": type(exc).__name__},
                locals().get("display_values", []))
    except (UnicodeDecodeError, IndexError, ValueError, CubeStreamError) as exc:
        return ({"status": "selected_cube_parse_error",
                 "decompressed_member_bytes_read": bytes_read,
                 "values_parsed": locals().get("value_count", 0),
                 "parse_error": str(exc)[:200]},
                locals().get("display_values", []))
    atom_frame_hash = hashlib.sha256(json.dumps(
        atom_rows, sort_keys=True, separators=(",", ":")).encode("utf-8")).hexdigest()
    complete = value_count == voxel_count
    summary = {
        "status": "selected_cube_values_verified" if complete else "selected_cube_value_count_mismatch",
        "declared_atom_count": atom_count,
        "atom_count_read": len(atom_rows),
        "atom_number_histogram": {str(key): value for key, value in sorted(histogram.items())},
        "complete_atom_frame": True,
        "atom_frame_sha256": atom_frame_hash,
        "atom_frame": atom_rows,
        "origin": origin,
        "axes": axes,
        "signed_grid_shape": signed_grid_shape,
        "grid_shape": grid_shape,
        "voxel_count": voxel_count,
        "values_parsed": value_count,
        "minimum": minimum,
        "maximum": maximum,
        "negative_count": negative_count,
        "positive_count": positive_count,
        "zero_count": zero_count,
        "value_units": "as-deposited; no scalar unit stated by CUBE header/README",
        "field_interpretation": "real-space Wannier-function field per Wannier90 CUBE writer and archive README; do not interpret as |psi|^2",
        "spatial_units_signal": "angstrom" if signed_grid_shape[0] < 0 else "bohr",
        "spatial_units_confidence": "common CUBE axis-count sign convention; verify against producer setting",
        "decompressed_member_bytes_read": bytes_read,
        "member_sha256": digest.hexdigest() if complete else None,
        "source_values_changed": False,
        "display_grid": {
            "shape": display_shape, "axis_stride": strides,
            "voxel_count": len(display_values),
            "sha256_f64_le": display_digest.hexdigest(),
            "interpolation": "none; exact source samples at stride-selected coordinates",
            "order": "x outer, y middle, z fastest", "max_dimension": max_display_dim,
        },
        "scalar_values_written_to_report": False,
    }
    return summary, display_values


def display_cube_gzip(summary: dict[str, Any], values: list[float], *, comment: str) -> bytes:
    """Serialize the bounded exact-stride values as gzip-compressed CUBE text."""
    if summary.get("status") != "selected_cube_values_verified":
        raise CubeStreamError("cannot serialize an unverified source CUBE")
    grid = summary["display_grid"]
    shape = grid["shape"]
    strides = grid["axis_stride"]
    if len(values) != grid["voxel_count"] or len(shape) != 3 or len(strides) != 3:
        raise CubeStreamError("display sample size or geometry is inconsistent")
    atom_rows = summary["atom_frame"]
    origin = summary["origin"]
    axes = summary["axes"]
    lines = [comment[:512], "Exact stride sample from the cited hosted CUBE; scalar units not supplied.",
             f"{len(atom_rows)} {origin[0]:.17g} {origin[1]:.17g} {origin[2]:.17g}"]
    for dimension, stride, axis in zip(shape, strides, axes):
        scaled = [component * stride for component in axis]
        lines.append(f"{dimension} {scaled[0]:.17g} {scaled[1]:.17g} {scaled[2]:.17g}")
    for atom in atom_rows:
        x, y, z = atom["xyz"]
        lines.append(f"{atom['atomic_number']} {atom['charge']:.17g} {x:.17g} {y:.17g} {z:.17g}")
    for start in range(0, len(values), 6):
        lines.append(" ".join(f"{value:.17g}" for value in values[start:start + 6]))
    plain = ("\n".join(lines) + "\n").encode("ascii")
    return gzip.compress(plain, compresslevel=9, mtime=0)
