#!/usr/bin/env python3
"""Generate one bounded, synthetic sklearn-to-ONNX pilot artifact in runner temp."""
from __future__ import annotations

import argparse
import hashlib
import importlib.metadata as metadata
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time
import traceback

MAX_REPORT_BYTES = 32768
MAX_MODEL_BYTES = 2 * 1024 * 1024
MAX_LICENSE_FILES = 256
MAX_LICENSE_TOTAL_BYTES = 8 * 1024 * 1024
PRIVATE_RELATIVE_PATH = Path("crystal-onnx-wasm-run") / "private"
PHASES = (
    "startup", "hosted-and-isolation-guard", "private-path-validation", "dependency-metadata-audit",
    "candidate-imports", "synthetic-fit", "synthetic-prediction", "onnx-conversion", "graph-validation",
    "private-artifact-write", "export-report-write",
)
MILESTONES = (
    "isolationVerified", "metadataAuditAttempted", "metadataAuditCompleted", "candidateImportsAttempted",
    "candidateImportsCompleted", "fitAttempted", "fitCompleted", "predictionAttempted", "predictionCompleted",
    "conversionAttempted", "converterReturned", "graphChecksStarted", "graphChecksCompleted",
    "artifactWriteAttempted", "artifactWriteCompleted", "privateRowsWritten", "exportCompleted", "exportReportWriteAttempted",
)
OWN_FUNCTIONS = {
    "verify_isolated_hosted_execution", "installed_dependency_audit", "validate_private_output_directory", "run_export", "main",
}


class RunProgress:
    def __init__(self) -> None:
        self.phase = "startup"
        self.milestones = {name: False for name in MILESTONES}

    def set_phase(self, phase: str) -> None:
        if phase not in PHASES:
            raise ValueError("diagnostic-phase-invalid")
        self.phase = phase

    def mark(self, name: str) -> None:
        if name not in self.milestones:
            raise ValueError("diagnostic-milestone-invalid")
        self.milestones[name] = True

    def snapshot(self) -> dict:
        return {"phase": self.phase, "milestones": dict(self.milestones)}


def build_failure_record(error: Exception, progress: RunProgress) -> dict:
    frames = []
    own_file = Path(__file__).resolve()
    for frame in traceback.extract_tb(error.__traceback__):
        try:
            if Path(frame.filename).resolve() != own_file or frame.name not in OWN_FUNCTIONS:
                continue
        except (OSError, RuntimeError):
            continue
        frames.append({"file": own_file.name, "line": int(frame.lineno), "function": frame.name})
    exception_type = type(error).__name__
    if not re.fullmatch(r"[A-Za-z][A-Za-z0-9_]{0,63}", exception_type):
        exception_type = "OtherException"
    return {"schema": 1, "state": "synthetic-export-failed", "phase": progress.phase,
            "exceptionType": exception_type, "ownTraceback": frames[-8:], "milestones": dict(progress.milestones),
            "scope": "synthetic-software-fixture-only", "exceptionMessageIncluded": False, "sourceTextIncluded": False}


def failure_receipt_allowed(out_dir: Path, runner_temp: Path) -> bool:
    expected = {
        "GITHUB_ACTIONS": "true", "RUNNER_ENVIRONMENT": "github-hosted",
        "RUNNER_OS": "Linux", "RUNNER_ARCH": "X64",
        "GITHUB_REPOSITORY": "wowo515151/crystal-developer", "GITHUB_EVENT_NAME": "workflow_dispatch",
        "GITHUB_REF": "refs/heads/main", "GITHUB_WORKFLOW_REF":
            "wowo515151/crystal-developer/.github/workflows/onnx-wasm-synthetic-pilot.yml@refs/heads/main",
        "HOSTED_EXECUTION_AUTHORIZED": "true", "GITHUB_RUN_ATTEMPT": "1",
    }
    if any(os.environ.get(key) != value for key, value in expected.items()):
        return False
    if not re.fullmatch(r"[a-f0-9]{40}", os.environ.get("GITHUB_SHA", "")):
        return False
    try:
        temp = runner_temp.resolve(strict=True)
        candidate = Path(os.path.abspath(out_dir))
        return (candidate == temp / PRIVATE_RELATIVE_PATH and candidate.is_dir() and not candidate.is_symlink()
                and candidate.resolve(strict=True) == candidate)
    except (OSError, RuntimeError):
        return False


def write_failure_record(out_dir: Path, runner_temp: Path, error: Exception, progress: RunProgress) -> bool:
    if not failure_receipt_allowed(out_dir, runner_temp):
        return False
    receipt = out_dir / "export-failure.json"
    raw = (json.dumps(build_failure_record(error, progress), sort_keys=True, separators=(",", ":")) + "\n").encode()
    if len(raw) > 8192:
        return False
    try:
        with receipt.open("xb") as stream:
            stream.write(raw)
            stream.flush()
            os.fsync(stream.fileno())
        return True
    except (FileExistsError, OSError):
        return False


def write_json(path: Path, value: object, limit: int = MAX_REPORT_BYTES) -> None:
    raw = (json.dumps(value, sort_keys=True, separators=(",", ":")) + "\n").encode()
    if len(raw) > limit:
        raise RuntimeError("report-limit")
    path.write_bytes(raw)


def verify_isolated_hosted_execution() -> dict:
    expected = {
        "GITHUB_ACTIONS": "true", "RUNNER_ENVIRONMENT": "github-hosted", "RUNNER_OS": "Linux",
        "RUNNER_ARCH": "X64", "GITHUB_REPOSITORY": "wowo515151/crystal-developer",
        "GITHUB_EVENT_NAME": "workflow_dispatch", "GITHUB_REF": "refs/heads/main",
        "GITHUB_WORKFLOW_REF": "wowo515151/crystal-developer/.github/workflows/onnx-wasm-synthetic-pilot.yml@refs/heads/main",
        "HOSTED_EXECUTION_AUTHORIZED": "true", "GITHUB_RUN_ATTEMPT": "1",
    }
    for key, value in expected.items():
        if os.environ.get(key) != value:
            raise RuntimeError("hosted-identity-refused")
    if not re.fullmatch(r"[a-f0-9]{40}", os.environ.get("GITHUB_SHA", "")):
        raise RuntimeError("hosted-identity-refused")
    if os.geteuid() == 0 or os.geteuid() != int(os.environ.get("ONNX_PILOT_UID", "-1")):
        raise RuntimeError("unprivileged-identity-refused")
    if os.getegid() != int(os.environ.get("ONNX_PILOT_GID", "-1")):
        raise RuntimeError("unprivileged-identity-refused")
    status = Path("/proc/self/status").read_text(encoding="ascii")
    for field in ("CapEff", "CapBnd", "CapAmb"):
        if not re.search(rf"^{field}:\s+0+$", status, re.MULTILINE):
            raise RuntimeError("capabilities-refused")
    if not re.search(r"^NoNewPrivs:\s+1$", status, re.MULTILINE):
        raise RuntimeError("no-new-privileges-refused")
    namespace = os.readlink("/proc/self/ns/net")
    if namespace == os.environ.get("ONNX_PILOT_HOST_NETNS"):
        raise RuntimeError("network-namespace-refused")
    interfaces = sorted(name for name in os.listdir("/sys/class/net") if name != "lo")
    routes = [line for line in Path("/proc/net/route").read_text(encoding="ascii").splitlines()[1:] if line.strip()]
    if interfaces or routes:
        raise RuntimeError("network-routes-refused")
    return {"networkNamespaceChanged": True, "nonLoopbackInterfaces": len(interfaces), "ipv4Routes": len(routes),
            "effectiveCapabilities": "0", "boundingCapabilities": "0", "ambientCapabilities": "0", "noNewPrivileges": True}


def installed_dependency_audit() -> dict:
    pin_path = Path(__file__).resolve().parent / "onnx-wasm-pilot-python-pins.json"
    pins = json.loads(pin_path.read_text(encoding="utf-8"))
    expected = {item["name"].lower().replace("_", "-"): item["version"] for item in pins["wheels"]}
    records, all_notices, total_notice_bytes = [], [], 0
    license_pattern = re.compile(r"^(?:licen[cs]es?|notice|copying|copyright|third[-_ ]party)(?:[._ -].*)?$", re.I)
    for name, version in sorted(expected.items()):
        dist = metadata.distribution(name)
        if dist.version != version:
            raise RuntimeError("installed-wheel-version-mismatch")
        metadata_message = dist.metadata
        license_value = metadata_message.get("License-Expression") or metadata_message.get("License") or "UNKNOWN"
        requirements = metadata_message.get_all("Requires-Dist", []) or []
        if len(requirements) > 64 or any(len(value) > 512 for value in requirements):
            raise RuntimeError("dependency-metadata-bound")
        files = []
        for item in dist.files or []:
            relative = str(item).replace("\\", "/")
            if not license_pattern.match(Path(relative).name):
                continue
            raw_notice_path = Path(dist.locate_file(item))
            if raw_notice_path.is_symlink():
                raise RuntimeError("license-path-refused")
            notice = raw_notice_path.resolve(strict=True)
            if not notice.is_file() or not notice.is_relative_to(Path(sys.prefix).resolve()):
                raise RuntimeError("license-path-refused")
            if notice.stat().st_size > 1024 * 1024:
                raise RuntimeError("license-file-bound")
            raw = notice.read_bytes()
            row = {"path": relative[:512], "bytes": len(raw), "sha256": hashlib.sha256(raw).hexdigest()}
            files.append(row)
            all_notices.append({"package": name, **row})
            total_notice_bytes += len(raw)
            if len(all_notices) > MAX_LICENSE_FILES or total_notice_bytes > MAX_LICENSE_TOTAL_BYTES:
                raise RuntimeError("license-inventory-bound")
        encoded = json.dumps(sorted(files, key=lambda item: item["path"]), sort_keys=True, separators=(",", ":")).encode()
        records.append({"name": name, "version": version, "license": license_value[:256],
                        "requiresDist": requirements, "licenseFileCount": len(files),
                        "licenseInventorySHA256": hashlib.sha256(encoded).hexdigest(), "licenseFiles": files})
    pip_check = subprocess.run([sys.executable, "-I", "-m", "pip", "check"], check=False,
                               stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE,
                               timeout=20, env={"PATH": os.environ.get("PATH", "/usr/bin:/bin"), "HOME": os.environ.get("HOME", "")})
    if pip_check.returncode != 0 or len(pip_check.stdout) + len(pip_check.stderr) > 8192:
        raise RuntimeError("dependency-closure-check")
    notices = json.dumps(sorted(all_notices, key=lambda item: (item["package"], item["path"])),
                         sort_keys=True, separators=(",", ":")).encode()
    return {"pipCheck": "passed", "packages": records,
            "unknownLicensePackages": [item["name"] for item in records if item["license"] == "UNKNOWN"],
            "packagesWithoutLicenseNoticeFiles": [item["name"] for item in records if item["licenseFileCount"] == 0],
            "licenseNoticeFiles": len(all_notices),
            "licenseNoticeBytes": total_notice_bytes, "licenseNoticeInventorySHA256": hashlib.sha256(notices).hexdigest(),
            "licenseTextInReport": False, "licenseFilesRemovedWithRunnerTemp": True}


def validate_private_output_directory(out_dir: Path, runner_temp: Path) -> Path:
    temp = runner_temp.resolve(strict=True)
    candidate = Path(os.path.abspath(out_dir))
    expected = temp / PRIVATE_RELATIVE_PATH
    if candidate != expected or candidate.is_symlink() or not candidate.is_dir():
        raise RuntimeError("temporary-path-out-of-scope")
    if candidate.resolve(strict=True) != expected:
        raise RuntimeError("temporary-path-out-of-scope")
    return candidate


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--out-dir", required=True)
    args = parser.parse_args()
    progress = RunProgress()
    runner_temp = None
    out_dir = None
    try:
        runner_temp = Path(os.environ.get("RUNNER_TEMP", "")).resolve(strict=True)
        progress.set_phase("private-path-validation")
        out_dir = validate_private_output_directory(Path(args.out_dir), runner_temp)
        return run_export(out_dir, progress)
    except Exception as exc:
        if runner_temp is not None and out_dir is not None:
            try:
                write_failure_record(out_dir, runner_temp, exc, progress)
            except Exception:
                pass
        raise


def run_export(out_dir: Path, progress: RunProgress) -> int:
    progress.set_phase("hosted-and-isolation-guard")
    isolation = verify_isolated_hosted_execution()
    progress.mark("isolationVerified")
    if os.geteuid() == 0:
        raise RuntimeError("root-execution-refused")

    started = time.monotonic()
    progress.set_phase("dependency-metadata-audit")
    progress.mark("metadataAuditAttempted")
    dependency_audit = installed_dependency_audit()
    progress.mark("metadataAuditCompleted")
    progress.set_phase("candidate-imports")
    progress.mark("candidateImportsAttempted")
    import numpy as np
    import onnx
    import sklearn
    import scipy
    import skl2onnx
    from onnx import TensorProto
    from skl2onnx import convert_sklearn
    from skl2onnx.common.data_types import FloatTensorType
    from sklearn.linear_model import LinearRegression
    progress.mark("candidateImportsCompleted")

    # Synthetic rows only; values and predictions stay private to the runner.
    train_x = np.asarray([[0, 0], [1, 0], [0, 1], [1, 1], [2, 1]], dtype=np.float32)
    train_y = np.asarray([1, 4, 3, 6, 9], dtype=np.float32)
    rows = np.asarray([[1, 0], [0.5, 1]], dtype=np.float32)
    progress.set_phase("synthetic-fit")
    progress.mark("fitAttempted")
    model = LinearRegression().fit(train_x, train_y)
    progress.mark("fitCompleted")
    progress.set_phase("synthetic-prediction")
    progress.mark("predictionAttempted")
    predictions = model.predict(rows).astype(np.float32)
    progress.mark("predictionCompleted")
    if not np.allclose(predictions, np.asarray([4.0, 4.5], dtype=np.float32), rtol=0.0, atol=1e-6):
        raise RuntimeError("synthetic-fit-invariant")

    progress.set_phase("onnx-conversion")
    progress.mark("conversionAttempted")
    graph = convert_sklearn(model, initial_types=[("features", FloatTensorType([None, 2]))],
                            target_opset={"": 17, "ai.onnx.ml": 3})
    progress.mark("converterReturned")
    progress.set_phase("graph-validation")
    progress.mark("graphChecksStarted")
    onnx.checker.check_model(graph)
    if graph.functions or graph.training_info:
        raise RuntimeError("unexpected-onnx-model-form")
    if any(item.external_data or item.data_location != TensorProto.DEFAULT for item in graph.graph.initializer):
        raise RuntimeError("external-onnx-data-refused")
    if any(node.domain not in ("", "ai.onnx.ml") for node in graph.graph.node):
        raise RuntimeError("custom-onnx-domain-refused")
    if len(graph.graph.input) != 1 or len(graph.graph.output) != 1:
        raise RuntimeError("onnx-io-count")

    input_value, output_value = graph.graph.input[0], graph.graph.output[0]
    if input_value.name != "features" or input_value.type.tensor_type.elem_type != TensorProto.FLOAT:
        raise RuntimeError("onnx-input-contract")
    if output_value.type.tensor_type.elem_type != TensorProto.FLOAT:
        raise RuntimeError("onnx-output-contract")
    model_bytes = graph.SerializeToString()
    if not model_bytes or len(model_bytes) > MAX_MODEL_BYTES:
        raise RuntimeError("onnx-size-bound")
    progress.mark("graphChecksCompleted")

    progress.set_phase("private-artifact-write")
    artifact = out_dir / "synthetic-model.onnx"
    progress.mark("artifactWriteAttempted")
    artifact.write_bytes(model_bytes)
    progress.mark("artifactWriteCompleted")
    write_json(out_dir / "synthetic-private.json", {"rows": rows.tolist(), "sklearnValues": predictions.tolist()})
    progress.mark("privateRowsWritten")
    opsets = sorted(({"domain": entry.domain, "version": entry.version} for entry in graph.opset_import),
                    key=lambda item: (item["domain"], item["version"]))
    operators = sorted({(node.domain, node.op_type) for node in graph.graph.node})
    elapsed_ms = round((time.monotonic() - started) * 1000)
    if elapsed_ms > 60_000:
        raise RuntimeError("python-wall-limit")
    progress.set_phase("export-report-write")
    progress.mark("exportCompleted")
    progress.mark("exportReportWriteAttempted")
    report = {
        "schema": 1,
        "state": "exported-synthetic-model-private-to-runner",
        "scope": "synthetic-software-fixture-only",
        "python": sys.version.split()[0],
        "numpy": np.__version__,
        "scipy": scipy.__version__,
        "scikitLearn": sklearn.__version__,
        "skl2onnx": skl2onnx.__version__,
        "onnx": onnx.__version__,
        "dependencyAudit": dependency_audit,
        "isolation": isolation,
        "artifactBytes": len(model_bytes),
        "artifactSHA256": hashlib.sha256(model_bytes).hexdigest(),
        "irVersion": graph.ir_version,
        "input": {"name": input_value.name, "type": "float32", "rank": len(input_value.type.tensor_type.shape.dim), "width": 2},
        "output": {"name": output_value.name, "type": "float32", "rank": len(output_value.type.tensor_type.shape.dim)},
        "opsets": opsets,
        "operators": [{"domain": domain, "name": name} for domain, name in operators],
        "externalData": False,
        "customDomains": False,
        "trainingInfoCount": len(graph.training_info),
        "elapsedMs": elapsed_ms,
        "executionProgress": progress.snapshot(),
    }
    write_json(out_dir / "export-report.json", report)
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except Exception as exc:
        permitted = {
            "temporary-path-out-of-scope", "root-execution-refused", "synthetic-fit-invariant",
            "unexpected-onnx-model-form", "external-onnx-data-refused", "custom-onnx-domain-refused",
            "onnx-io-count", "onnx-input-contract", "onnx-output-contract", "onnx-size-bound", "report-limit",
            "python-wall-limit",
        }
        code = str(exc) if str(exc) in permitted else "export-failed"
        print(code, file=sys.stderr)
        raise SystemExit(1)
