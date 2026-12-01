"""Hosted-only Gemmi numerical oracle; imports the pinned dependency only after environment validation."""
import hashlib
import importlib.metadata
import importlib.util
import json
import math
from pathlib import Path

HERE = Path(__file__).resolve().parent


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def main():
    controller = load("cd_pipeline", HERE / "pipeline.py")
    pins = json.loads((HERE / "reviewed-pins.json").read_text(encoding="utf-8"))
    controller.assert_hosted(pins)
    # No third-party import occurs before the exact hosted interpreter/image guard.
    import gemmi
    if gemmi.__version__ != pins["gemmi"]["version"]:
        raise ValueError("Gemmi version differs from reviewed wheel")
    fixtures = load("cd_normalization_checks", HERE.parent / "tests/data-normalization/check.py")
    report = fixtures.run_checks()
    report["gemmiVersion"] = gemmi.__version__
    report["gemmiReferences"] = []

    def close(a, b):
        if not math.isclose(a, b, rel_tol=1e-11, abs_tol=1e-11):
            raise AssertionError("Independent geometry oracle differs")

    for case in fixtures.GEOMETRY:
        # Gemmi uses column-vector multiplication. A^T maps fractional to Cartesian.
        matrix = gemmi.Mat33()
        matrix.fromlist([list(column) for column in zip(*case["rows"])])
        cartesian = (matrix @ gemmi.Vec3(*case["fractional"])).tolist()
        fractional = (matrix.inverse() @ gemmi.Vec3(*case["cartesian"])).tolist()
        for observed, expected in zip(cartesian, case["cartesian"]):
            close(observed, expected)
        for observed, expected in zip(fractional, case["fractional"]):
            close(observed, expected)
        close(matrix.determinant(), case["volume"])
        rows = case["rows"]
        lengths = [math.hypot(*row) for row in rows]

        def angle(i, j):
            return math.degrees(math.acos(max(-1, min(1, sum(a*b for a, b in zip(rows[i], rows[j])) / (lengths[i] * lengths[j])))))
        cell = gemmi.UnitCell(*lengths, angle(1, 2), angle(0, 2), angle(0, 1))
        close(cell.volume, case["volume"])
        # UnitCell has a conventional Cartesian orientation, not the arbitrary source frame.
        # Its volume is independent; Mat33 above independently checks the actual row frame.
        report["gemmiReferences"].append({"name": case["name"], "cartesian": cartesian,
            "fractional": fractional, "matrixVolume": matrix.determinant(), "unitCellVolume": cell.volume,
            "state": "passed"})
    distribution = importlib.metadata.distribution("gemmi")
    licenses = []
    for entry in distribution.files or []:
        if "license" not in str(entry).lower() and "notice" not in entry.name.lower():
            continue
        path = distribution.locate_file(entry).resolve(strict=True)
        package_root = distribution.locate_file("").resolve(strict=True)
        if not path.is_relative_to(package_root) or not path.is_file() or path.stat().st_size > 256 * 1024:
            raise ValueError("Unexpected installed license file")
        raw = path.read_bytes()
        licenses.append({"path": str(entry), "sha256": hashlib.sha256(raw).hexdigest(), "text": raw.decode("utf-8", errors="strict")})
    if not licenses:
        raise ValueError("Gemmi installed license texts missing")
    report["toolingInventory"] = {"name": "gemmi", "version": gemmi.__version__, "license": "MPL-2.0",
        "wheelSHA256": pins["gemmi"]["wheel"]["sha256"], "shippedApplicationComponent": False, "licenseTexts": licenses,
        "installer": {"name": "pip", "version": importlib.metadata.version("pip"), "source": "isolated venv provisioned from pinned hosted image; no pip upgrade"}}
    print(json.dumps(report, allow_nan=False))


if __name__ == "__main__":
    main()
